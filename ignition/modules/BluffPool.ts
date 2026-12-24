import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

// Deploys the funding pool for Zama's cUSDC on BSC testnet, and the one-signature test money helper.
// Neither has an owner. Then `npm run export:web` hands the addresses to the site.
export default buildModule('BluffPoolV1', (m) => {
  const token = m.getParameter<string>('token', '0xbD875FBC6048461f703691793049Da082CeF9e78');
  const registry = m.getParameter<string>('registry', '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43');
  const pool = m.contract('BluffPool', [token, registry]);
  const funds = m.contract('TestPoolFunds', []);
  return { pool, funds };
});
