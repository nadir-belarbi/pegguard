export {
  payX402WithSmartAccount,
  type PayX402WithSmartAccountOptions,
} from './client.js';
export {
  DEFAULT_X402_PRICE_STROOPS,
  filterPolicyEventsFromSimulateRpc,
  startPegGuardX402Server,
  startPolicyAwareRpcAdapter,
  type PegGuardX402ServerHandle,
  type PegGuardX402ServerOptions,
} from './server.js';
export {
  escapeHtml,
  formatStroopsWithXlm,
  redactSecretKeys,
  renderDashboardHtml,
} from './ui.js';
export { runPegGuardDemo, type RunPegGuardDemoOptions } from './demo.js';
export { startDashboardServer } from './web-server.js';
