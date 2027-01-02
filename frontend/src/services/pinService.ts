import { http } from './http';

export interface PinVerifyResponse {
  success: boolean;
  fingerprint_token: string;
  expires_in: string;
}

export interface PinStatus {
  ready: boolean;
  has_pin: boolean;
  viewable: boolean;
  has_fingerprint: boolean;
  request_pending: boolean;
  notice: 'NEW' | 'ROTATE' | 'REVIEW' | null;
}

export const pinService = {
  status: async (): Promise<PinStatus> => http<PinStatus>('/api/user/pin-status', { skipErrorNotification: true }),

  /** Xem lần đầu (không cần vân tay) — chỉ khi status.notice = 'NEW' */
  takeFirstView: async (): Promise<{ pin: string }> =>
    http<{ pin: string }>('/api/user/my-pin', { skipErrorNotification: true }),

  /** Xem lại mã PIN: máy chủ chỉ trả mã sau khi quét đúng vân tay trên đầu đọc deviceId */
  reveal: async (deviceId: string, signal: AbortSignal, scanId: string): Promise<{ pin: string }> =>
    http<{ pin: string }>('/api/user/my-pin/reveal', {
      method: 'POST',
      headers: { 'X-Device-FP': deviceId, 'X-Scan-Id': scanId },
      skipErrorNotification: true,
      signal,
    }),

  /** Bậc mở khoá chat AI: đã có token vân tay cấp 3, nhập PIN để thêm cấp 4-5. Trả token mới dưới tên fingerprint_token cho khớp modal PIN. */
  unlockHigher: async (unlockToken: string, pin: string): Promise<PinVerifyResponse> => {
    const res = await http<{ success: boolean; unlock_token: string; expires_in: string }>('/api/auth/unlock/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unlock_token: unlockToken, pin }),
      skipErrorNotification: true,
    });
    return { success: res.success, fingerprint_token: res.unlock_token, expires_in: res.expires_in };
  },

  verify: async (pinChallengeToken: string, pin: string): Promise<PinVerifyResponse> => {
    return http<PinVerifyResponse>('/api/auth/pin/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin_challenge_token: pinChallengeToken, pin }),
      skipErrorNotification: true,
    });
  },
};

export default pinService;