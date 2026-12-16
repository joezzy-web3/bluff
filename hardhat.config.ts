import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

import templateTasks from './tasks/index.js';

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin, templateTasks],
  solidity: {
    profiles: {
      default: {
        version: '0.8.27',
        // The optimizer keeps BluffVault under the 24 KB contract size limit,
        // and tests run on the same bytecode that gets deployed.
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
      production: {
        version: '0.8.27',
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: 'edr-simulated',
      chainType: 'l1',
    },
    localhost: {
      type: 'http',
      chainType: 'l1',
      chainId: 31337,
      url: 'http://127.0.0.1:8545',
    },
    bscTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
      // Read from the encrypted Hardhat keystore (npx hardhat keystore set BSC_TESTNET_PRIVATE_KEY),
      // never from a file in the repo.
      accounts: [configVariable('BSC_TESTNET_PRIVATE_KEY')],
    },
    bscTestnetGuardians: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
      // Guardian 1 and Guardian 2, for testnet runs only (keystore: GUARDIAN_1_KEY, GUARDIAN_2_KEY).
      accounts: [configVariable('GUARDIAN_1_KEY'), configVariable('GUARDIAN_2_KEY')],
    },
    sepolia: {
      type: 'http',
      chainType: 'l1',
      chainId: 11155111,
      url: configVariable('SEPOLIA_RPC_URL'),
      accounts: [configVariable('SEPOLIA_PRIVATE_KEY')],
    },
  },
  verify: {
    etherscan: {
      apiKey: configVariable('ETHERSCAN_API_KEY'),
    },
  },
});
