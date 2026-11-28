'use strict';

const crypto = require('crypto');
const { User, Institution, InstitutionStudent } = require('../models');
const jwt = require('jsonwebtoken');
const { enviarConfirmacaoEmail } = require('../services/emailService');

const HASH_ITERATIONS = 120000;
const HASH_KEYLEN = 64;
const HASH_DIGEST = 'sha512';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto
    .pbkdf2Sync(password, salt, HASH_ITERATIONS, HASH_KEYLEN, HASH_DIGEST)
    .toString('hex');

  return `${HASH_ITERATIONS}$${salt}$${derivedKey}`;
}

function createEmailVerification(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  user.emailVerificationTokenHash = tokenHash;
  user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  return token;
}

async function sendEmailVerification(user) {
  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
  const verificationUrl = `${frontendUrl}/verify-email/?token=${encodeURIComponent(
    createEmailVerification(user)
  )}`;

  await user.save({
    fields: ['emailVerificationTokenHash', 'emailVerificationExpiresAt'],
  });

  try {
    return await enviarConfirmacaoEmail({
      to: user.email,
      nome: user.fullName,
      verificationUrl,
    });
  } catch (error) {
    console.error('Erro ao enviar e-mail de confirmação:', error);
    return { sent: false, reason: 'SMTP_ERROR' };
  }
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') {
    return false;
  }



  const [iterations, salt, key] = storedHash.split('$');
  if (!iterations || !salt || !key) {
    return false;
  }

  const derivedKey = crypto
    .pbkdf2Sync(password, salt, parseInt(iterations, 10), HASH_KEYLEN, HASH_DIGEST)
    .toString('hex');

  return crypto.timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(derivedKey, 'hex'));
}

async function register(req, res) {
  try {
    const { email, password, fullName, role, institutionName, institutionNames, ra } = req.body;
    const normalizedRole = role === 'aluno' ? 'aluno' : 'instituicao';
    const requestedInstitutionNames = Array.isArray(institutionNames)
      ? institutionNames
      : institutionName
        ? [institutionName]
        : [];
    const normalizedInstitutionNames = [...new Set(
      requestedInstitutionNames
        .map((value) => typeof value === 'string' ? value.trim() : '')
        .filter(Boolean)
    )];

    if (!email || !password) {
      return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
    }

    if (normalizedRole === 'instituicao' && normalizedInstitutionNames.length === 0) {
      return res.status(400).json({ error: 'A instituição é obrigatória para usuários do tipo instituição.' });
    }

    if (normalizedRole === 'aluno' && normalizedInstitutionNames.length === 0) {
      return res.status(400).json({ error: 'A instituição é obrigatória para usuários do tipo aluno.' });
    }

    if (normalizedRole === 'aluno' && (!ra || !ra.trim())) {
      return res.status(400).json({ error: 'O RA ou matrícula é obrigatório para usuários do tipo aluno.' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existingUser = await User.findOne({ where: { email: normalizedEmail } });

    if (existingUser) {
      return res.status(409).json({ error: 'Já existe um usuário cadastrado com este e-mail.' });
    }

    const passwordHash = hashPassword(password);

    if (normalizedRole === 'instituicao') {
      const institutionNameValue = normalizedInstitutionNames[0];
      const [institution] = await Institution.findOrCreate({
        where: { name: institutionNameValue },
        defaults: { name: institutionNameValue },
      });

      const user = await User.create({
        fullName: fullName?.trim() || null,
        email: normalizedEmail,
        passwordHash,
        role: normalizedRole,
        institutionId: institution.id,
        emailVerified: false,
      });

      await sendEmailVerification(user);

      return res.status(201).json({
        message: 'Instituição registrada. Confirme seu e-mail para ativar a conta.',
        user: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          role: user.role,
          institutionId: user.institutionId,
          institutionName: institution.name,
          ra: user.ra,
          isActive: user.isActive,
        },
      });
    }

    const institutions = [];
    for (const institutionNameValue of normalizedInstitutionNames) {
      const institution = await Institution.findOne({ where: { name: institutionNameValue } });

      if (!institution) {
        return res.status(400).json({ error: 'Selecione uma instituição cadastrada e ativa.' });
      }

      institutions.push(institution);
    }

    const user = await User.create({
      fullName: fullName?.trim() || null,
      email: normalizedEmail,
      passwordHash,
      role: normalizedRole,
      ra: ra?.trim() || null,
      emailVerified: false,
    });

    await Promise.all(
      institutions.map((institution) =>
        InstitutionStudent.findOrCreate({
          where: {
            institutionId: institution.id,
            studentId: user.id,
          },
          defaults: {
            institutionId: institution.id,
            studentId: user.id,
          },
        })
      )
    );

    await sendEmailVerification(user);

    return res.status(201).json({
      message: 'Aluno registrado. Confirme seu e-mail para ativar a conta.',
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        ra: user.ra,
        institutions: institutions.map((institution) => ({
          id: institution.id,
          name: institution.name,
        })),
        isActive: user.isActive,
      },
    });
  } catch (error) {
    console.error('Erro ao registrar usuário:', error);
    return res.status(500).json({ error: 'Erro interno ao registrar usuário.', details: error.message });
  }
}

async function getInstitutions(req, res) {
  try {
    const institutions = await Institution.findAll({
      attributes: ['name'],
      order: [['name', 'ASC']],
    });

    const institutionNames = institutions
      .map((institution) => institution.name?.trim())
      .filter(Boolean);

    return res.status(200).json({ institutions: [...new Set(institutionNames)] });
  } catch (error) {
    console.error('Erro ao buscar instituições:', error);
    return res.status(500).json({ error: 'Erro ao buscar instituições.' });
  }
}

async function login(req, res) {
  try {
    const { email, password, role } = req.body;
    const requestedRole = role === 'aluno' ? 'aluno' : 'instituicao';

    if (!email || !password) {
      return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({
      where: { email: normalizedEmail },
      include: [{
        model: Institution,
        as: 'institution',
        attributes: ['id', 'name'],
      }],
    });

    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    }

    if (requestedRole && user.role !== requestedRole) {
      return res.status(401).json({ error: 'Tipo de usuário inválido para este login.' });
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'Conta inativa. Entre em contato com o administrador.' });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        error: 'Confirme seu e-mail antes de entrar.',
        emailVerificationRequired: true,
      });
    }

    const token = jwt.sign(
      {
        id: user.id,
        role: user.role,
        institutionId: user.institutionId || null,
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '2h' }
    );

    return res.status(200).json({
      message: 'Login realizado com sucesso.',
      token,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        institutionId: user.institutionId,
        institutionName: user.institution?.name || null,
        contractAddress: user.institution?.contractAddress || null,
        ra: user.ra,
        isActive: user.isActive,
      },
    });
  } catch (error) {
    console.error('Erro ao fazer login:', error);
    return res.status(500).json({ error: 'Erro interno ao autenticar usuário.', details: error.message });
  }
}

async function verifyEmail(req, res) {
  try {
    const token = req.body?.token || req.params?.token;
    if (!token) {
      return res.status(400).json({ error: 'Token de confirmação não informado.' });
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({
      where: { emailVerificationTokenHash: tokenHash },
    });

    if (!user) {
      return res.status(400).json({ error: 'Link de confirmação inválido.' });
    }

    if (!user.emailVerificationExpiresAt || user.emailVerificationExpiresAt.getTime() < Date.now()) {
      return res.status(400).json({ error: 'Link de confirmação expirado. Solicite um novo e-mail.' });
    }

    if (!user.emailVerified) {
      await user.update({
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationExpiresAt: null,
      });
    }

    return res.status(200).json({ message: 'E-mail confirmado com sucesso.' });
  } catch (error) {
    console.error('Erro ao confirmar e-mail:', error);
    return res.status(500).json({ error: 'Erro interno ao confirmar e-mail.' });
  }
}

async function resendVerificationEmail(req, res) {
  try {
    const email = req.body?.email?.toLowerCase().trim();
    if (!email) {
      return res.status(400).json({ error: 'E-mail obrigatório.' });
    }

    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }
    if (user.emailVerified) {
      return res.status(200).json({ message: 'Este e-mail já foi confirmado.' });
    }

    await sendEmailVerification(user);
    return res.status(200).json({ message: 'Novo e-mail de confirmação enviado.' });
  } catch (error) {
    console.error('Erro ao reenviar confirmação:', error);
    return res.status(500).json({ error: 'Erro interno ao reenviar confirmação.' });
  }
}

async function getProfile(req, res) {
  try {
    const usuarioId = req.usuarioLogado?.id;

    if (!usuarioId) {
      return res.status(401).json({ error: 'Não autorizado. Identificação do usuário não encontrada.' });
    }

    const user = await User.findByPk(usuarioId, {
      attributes: ['id', 'fullName', 'email', 'role', 'institutionId', 'isActive', 'createdAt'],
      include: [{
        model: Institution,
        as: 'institution',
        attributes: ['id', 'name'],
      }],
    });

    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    return res.status(200).json({
      message: 'Perfil recuperado com sucesso.',
      user: {
        ...user.toJSON(),
        institutionName: user.institution?.name || null,
        contractAddress: user.institution?.contractAddress || null,
      },
    });

  } catch (error) {
    console.error('Erro ao obter perfil do usuário:', error);
    return res.status(500).json({ 
      error: 'Erro interno ao recuperar perfil.', 
      details: error.message 
    });
  }
}

module.exports = {
  register,
  login,
  getProfile,
  getInstitutions,
  verifyEmail,
  resendVerificationEmail,
};
