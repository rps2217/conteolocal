import type { UserRole } from '../../types';

export interface SettingsDraft {
  apiUrl: string;
  token: string;
  userName: string;
  role: UserRole;
  deviceName: string;
  catalogSheet: string;
  gmailBridgeUrl: string;
  gmailBridgeToken: string;
  manifestSendersText: string;
  manifestRequireWord: boolean;
  manifestFilterRecipient: string;
  manifestFilterCommune: string;
  expiryBridgeUrl: string;
  expiryBridgeSpreadsheetId: string;
  expiryBridgeToken: string;
}

export interface ViewerModalState {
  open: boolean;
  title: string;
  filename: string;
  url: string;
  subtitle?: string;
}
