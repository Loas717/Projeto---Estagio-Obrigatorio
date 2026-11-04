'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn('Institutions', 'chain_id', {
            type: Sequelize.BIGINT,
            allowNull: true,
            defaultValue: 421614,
            after: 'contract_address',
            comment: 'Chain ID da rede de teste onde o contrato foi implantado',
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn('Institutions', 'chain_id');
    },
};
