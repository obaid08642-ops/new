/**
 * Core Config — barrel export
 */
export {
  config, ENVIRONMENT,
  applyRemoteConfig,
  isDev, isStaging, isProd, isRTLLocale,
  type AppConfig, type AppEnvironment,
} from './ConfigManager';
export {
  SA_MARKET_VIEW,
  parseMarketView,
  parseEmergencyNumbers,
  applyMarketView,
  loadMarketConfig,
  currentMarketView,
  currentMarketId,
  currentEmergencyNumbers,
  type MarketView,
  type EmergencyNumbers,
} from './market';
