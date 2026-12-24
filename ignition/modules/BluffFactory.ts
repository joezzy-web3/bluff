import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Deploys BluffFactory (which deploys the one vault implementation) and the TestFunds helper, once
// per chain. Neither has an owner, so anyone may deploy them. Then `npm run export:web` hands the
// addresses to the site and the record script.
export default buildModule('BluffV7', (m) => {
  // Zama's Confidential Token Wrappers Registry on BSC testnet: every vault the factory makes
  // refuses a token this registry doesn't list as valid.
  const registry = m.getParameter<string>('registry', '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43');
  const factory = m.contract('BluffFactory', [registry]);
  const funds = m.contract('TestFunds', []);
  return { factory, funds };
});
