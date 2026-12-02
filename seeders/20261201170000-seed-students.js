'use strict';

const crypto = require('crypto');
const { QueryTypes } = require('sequelize');

const password = 'Aluno@123';
const students = [
  { fullName: 'Ana Silva', email: 'ana.silva@example.test', ra: '20260001' },
  { fullName: 'Bruno Santos', email: 'bruno.santos@example.test', ra: '20260002' },
  { fullName: 'Camila Oliveira', email: 'camila.oliveira@example.test', ra: '20260003' },
  { fullName: 'Diego Costa', email: 'diego.costa@example.test', ra: '20260004' },
  { fullName: 'Eduarda Souza', email: 'eduarda.souza@example.test', ra: '20260005' },
];

function hashPassword(value) {
  const iterations = 120000;
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(value, salt, iterations, 64, 'sha512').toString('hex');

  return `${iterations}$${salt}$${hash}`;
}

module.exports = {
  async up(queryInterface) {
    const [institution] = await queryInterface.sequelize.query(
      'SELECT id FROM "Institutions" WHERE id = 5',
      { type: QueryTypes.SELECT }
    );

    if (!institution) {
      throw new Error('Cadastre uma instituição antes de executar o seeder de alunos.');
    }

    const emails = students.map((student) => student.email);
    const existingUsers = await queryInterface.sequelize.query(
      'SELECT id, email, role FROM "Users" WHERE email IN (:emails)',
      {
        replacements: { emails },
        type: QueryTypes.SELECT,
      }
    );
    const existingEmails = new Set(existingUsers.map((user) => user.email));
    const now = new Date();
    const newStudents = students
      .filter((student) => !existingEmails.has(student.email))
      .map((student) => ({
        ...student,
        passwordHash: hashPassword(password),
        role: 'aluno',
        isActive: true,
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationExpiresAt: null,
        createdAt: now,
        updatedAt: now,
      }));

    if (newStudents.length) {
      await queryInterface.bulkInsert('Users', newStudents);
    }

    const seededUsers = await queryInterface.sequelize.query(
      'SELECT id, email, role FROM "Users" WHERE email IN (:emails)',
      {
        replacements: { emails },
        type: QueryTypes.SELECT,
      }
    );
    const studentIds = seededUsers
      .filter((user) => user.role === 'aluno')
      .map((user) => user.id);

    if (!studentIds.length) {
      return;
    }

    const existingLinks = await queryInterface.sequelize.query(
      'SELECT "studentId" FROM "InstitutionStudents" WHERE "institutionId" = :institutionId AND "studentId" IN (:studentIds)',
      {
        replacements: { institutionId: institution.id, studentIds },
        type: QueryTypes.SELECT,
      }
    );
    const linkedStudentIds = new Set(existingLinks.map((link) => link.studentId));
    const linksToCreate = studentIds
      .filter((studentId) => !linkedStudentIds.has(studentId))
      .map((studentId) => ({
        institutionId: institution.id,
        studentId,
        createdAt: now,
        updatedAt: now,
      }));

    if (linksToCreate.length) {
      await queryInterface.bulkInsert('InstitutionStudents', linksToCreate);
    }
  },

  async down(queryInterface) {
    const emails = students.map((student) => student.email);
    const seededUsers = await queryInterface.sequelize.query(
      'SELECT id FROM "Users" WHERE email IN (:emails) AND role = :role',
      {
        replacements: { emails, role: 'aluno' },
        type: QueryTypes.SELECT,
      }
    );
    const studentIds = seededUsers.map((user) => user.id);

    if (studentIds.length) {
      await queryInterface.bulkDelete(
        'InstitutionStudents',
        { studentId: studentIds }
      );
    }

    await queryInterface.bulkDelete(
      'Users',
      { email: emails, role: 'aluno' }
    );
  },
};
