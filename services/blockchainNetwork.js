'use strict';

const { ethers } = require('ethers');

const NETWORKS = {
    11155111: {
        name: 'Ethereum Sepolia',
        rpcEnvironmentVariable: 'RPC_URL_SEPOLIA',
        defaultRpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    },
    421614: {
        name: 'Arbitrum Sepolia',
        rpcEnvironmentVariable: 'RPC_URL_ARBITRUM_SEPOLIA',
        defaultRpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    },
};

function getInstitutionChainId(institution) {
    const chainId = Number(institution?.chainId || 421614);
    if (!Object.hasOwn(NETWORKS, chainId)) {
        throw new Error(`A rede configurada para a instituição não é compatível (chain ID ${chainId}).`);
    }
    return chainId;
}

async function createProvider(chainId) {
    const network = NETWORKS[chainId];
    if (!network) {
        throw new Error(`Rede de teste não suportada (chain ID ${chainId}).`);
    }

    const networkRpcUrl = process.env[network.rpcEnvironmentVariable];
    if (networkRpcUrl) {
        const provider = new ethers.JsonRpcProvider(networkRpcUrl);
        const actualNetwork = await provider.getNetwork();
        if (Number(actualNetwork.chainId) !== chainId) {
            throw new Error(`${network.rpcEnvironmentVariable} não aponta para ${network.name}.`);
        }
        return provider;
    }

    if (process.env.RPC_URL) {
        const existingProvider = new ethers.JsonRpcProvider(process.env.RPC_URL);
        const existingNetwork = await existingProvider.getNetwork();
        if (Number(existingNetwork.chainId) === chainId) {
            return existingProvider;
        }
    }

    const provider = new ethers.JsonRpcProvider(network.defaultRpcUrl);
    const actualNetwork = await provider.getNetwork();
    if (Number(actualNetwork.chainId) !== chainId) {
        throw new Error(`O endpoint público não corresponde à rede ${network.name}.`);
    }
    return provider;
}

module.exports = {
    NETWORKS,
    createProvider,
    getInstitutionChainId,
};
