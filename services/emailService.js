const nodemailer = require('nodemailer');
const QRCode = require('qrcode');

function getTransporter() {
    const smtpHost = process.env.SMTP_HOST || process.env.EMAIL_HOST;
    const smtpUser = process.env.SMTP_USER || process.env.EMAIL_USER;
    const smtpPass = process.env.SMTP_PASS || process.env.EMAIL_PASS;

    if (!smtpHost || !smtpUser || !smtpPass) {
        return null;
    }

    return nodemailer.createTransport({
        host: smtpHost,
        port: Number(process.env.SMTP_PORT || process.env.EMAIL_PORT || 587),
        secure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
        auth: {
            user: smtpUser,
            pass: smtpPass,
        },
    });
}

async function enviarConfirmacaoEmail({ to, nome, verificationUrl }) {
    const transporter = getTransporter();
    if (!transporter) {
        console.warn('[EMAIL] SMTP não configurado. E-mail de confirmação não enviado.');
        return { sent: false, reason: 'SMTP_NOT_CONFIGURED' };
    }

    await transporter.sendMail({
        from: process.env.EMAIL_FROM || process.env.SMTP_USER || process.env.EMAIL_USER,
        to,
        subject: 'Confirme seu endereço de e-mail - UniChain',
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827;">
                <h1 style="color: #0f172a;">Confirme seu cadastro</h1>
                <p>Olá${nome ? `, ${nome}` : ''},</p>
                <p>Use o botão abaixo para confirmar seu endereço de e-mail e ativar sua conta na UniChain.</p>
                <p style="margin: 28px 0;">
                    <a href="${verificationUrl}" style="display: inline-block; background: #0284c7; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 700;">
                        Confirmar e-mail
                    </a>
                </p>
                <p style="font-size: 14px; color: #4b5563;">Este link expira em 24 horas. Se você não criou esta conta, ignore este e-mail.</p>
            </div>
        `,
    });

    return { sent: true };
}

async function enviarCertificadoPorEmail({ to, nomeAluno, curso, ra, ipfsLink, credential }) {
    const smtpHost = process.env.SMTP_HOST;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    if (!smtpHost || !smtpUser || !smtpPass) {
        console.warn('[EMAIL] SMTP não configurado. E-mail não enviado. Defina SMTP_HOST, SMTP_USER, SMTP_PASS e EMAIL_FROM no .env.');
        return { sent: false, reason: 'SMTP_NOT_CONFIGURED' };
    }

    const qrCodeBuffer = await QRCode.toBuffer(JSON.stringify(credential || {}, null, 2), {
        errorCorrectionLevel: 'M',
        width: 240,
        margin: 1,
        type: 'png',
    });

    const jsonContent = JSON.stringify(credential || {}, null, 2);
    
    const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
        auth: {
            user: smtpUser,
            pass: smtpPass,
        },
    });

    const assunto = `Seu diploma foi emitido - ${nomeAluno}`;
    
    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 640px; margin: 0 auto; color: #111827; background: #f9fafb; padding: 24px; border-radius: 12px;">
            <div style="background: linear-gradient(135deg, #0f172a, #1d4ed8); padding: 24px; border-radius: 12px; color: #ffffff; margin-bottom: 24px;">
                <h1 style="margin: 0; font-size: 28px;">Diploma emitido com sucesso</h1>
                <p style="margin: 10px 0 0; font-size: 16px; opacity: 0.9;">Olá, ${nomeAluno}</p>
            </div>

            <p style="font-size: 16px; line-height: 1.6; margin-bottom: 16px;">
                Seu certificado do curso <strong>${curso}</strong> foi emitido e registrado com segurança na blockchain.
            </p>

            <div style="background: #ffffff; border: 1px solid #e5e7eb; padding: 20px; border-radius: 12px; text-align: center; margin: 20px 0;">
                <p style="margin: 0 0 16px; font-weight: 700; font-size: 18px; color: #111827;">QR Code da credencial</p>
                
                <!-- 2. Alteração no HTML: Usando cid:qrcode-img no src da imagem -->
                <img src="cid:qrcode_certificado" alt="QR Code do certificado" style="width: 240px; height: 240px; border-radius: 12px; background: #ffffff; padding: 12px; border: 1px solid #e5e7eb;" />                
                <p style="margin: 16px 0 0; font-size: 14px; line-height: 1.5; color: #4b5563;">
                    Escaneie este QR Code para salvar a credencial no app da UniChain Wallet ou verificar a autenticidade do documento.
                </p>
            </div>

            <!-- 3. Alteração no HTML: Removido o botão de Baixar JSON (substituído por texto) -->
            <div style="margin: 20px 0; text-align: center;">
                <p style="font-size: 14px; color: #111827; font-weight: 600; margin-bottom: 16px;">
                    📄 O arquivo JSON da sua credencial está em anexo no final deste e-mail.
                </p>
                ${ipfsLink ? `<a href="${ipfsLink}" style="display: inline-block; background: #0f172a; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 700;">Visualizar PDF (IPFS)</a>` : ''}
            </div>

            <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 12px 16px; font-size: 14px; color: #1e3a8a;">
                <strong>RA:</strong> ${ra}<br />
                <strong>Curso:</strong> ${curso}
            </div>
        </div>
    `;

    await transporter.sendMail({
        from: process.env.EMAIL_FROM,
        to,
        subject: assunto,
        html,
        attachments: [
            {
                filename: 'qrcode.png',
                content: qrCodeBuffer,
                contentType: 'image/png',
                contentDisposition: 'inline',
                cid: 'qrcode_certificado'
            },
            {
                filename: `diploma_${String(ra || 'aluno').replace(/\s+/g, '_')}.json`,
                content: jsonContent,
                contentType: 'application/json'
            }
        ],
    });

    return { sent: true };
}

module.exports = { enviarCertificadoPorEmail, enviarConfirmacaoEmail };