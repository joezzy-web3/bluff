import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Deploys BluffFactory once per chain. The browser then makes each vault with one small
// create() call, owned by whoever calls it. Anyone may deploy the factory: it owns nothing.
export default buildModule('BluffFactoryModule', (m) => {
  // Zama's Confidential Token Wrappers Registry on BSC testnet: every vault the factory makes
  // refuses a token this registry doesn't list as valid.
  const registry = m.getParameter<string>('registry', '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43');
  const factory = m.contract('BluffFactory', [registry]);
  return { factory };
});
