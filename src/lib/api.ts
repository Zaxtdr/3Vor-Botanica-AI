import { auth } from './firebase';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

function sanitizeUiErrorMessage(raw: string | undefined, status: number): string {
  const msg = (raw || '').trim();
  const looksTechnical =
    !msg ||
    /(failed query|select\s+|order\s+by|from\s+"|where\s+"|pq:|drizzle|syntax\s+error|column\s+"|relation\s+")/i.test(
      msg
    );
  if (looksTechnical) {
    return status >= 500
      ? 'ขออภัย ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
      : 'ไม่พบข้อมูลที่ต้องการ กรุณาลองตรวจสอบคำค้นหาอีกครั้ง';
  }
  return msg;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders,
    ...((options.headers as Record<string, string>) || {}),
  };

  const response = await fetch(path, {
    ...options,
    headers,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    const message = sanitizeUiErrorMessage(payload?.error?.message, response.status);
    throw new Error(message);
  }

  return payload.data as T;
}

export async function streamChatMessage(
  sessionId: number,
  content: string,
  onChunk: (text: string) => void
): Promise<void> {
  const authHeaders = await getAuthHeaders();
  const response = await fetch(`/api/v1/ai/chats/${sessionId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({ content }),
  });

  if (!response.ok) {
    const errPayload = await response.json().catch(() => null);
    throw new Error(errPayload?.error?.message || 'ไม่สามารถส่งข้อความได้');
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('เบราว์เซอร์ไม่รองรับการรับข้อมูลแบบสตรีม');
  }

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n\n');
    buffer = lines.pop() || '';

    for (const block of lines) {
      const dataLine = block
        .split('\n')
        .find((line) => line.startsWith('data: '));
      if (!dataLine) continue;

      const jsonRaw = dataLine.slice(6).trim();
      if (!jsonRaw) continue;
      const evt = JSON.parse(jsonRaw) as {
        type: 'chunk' | 'done' | 'error';
        text?: string;
        message?: string;
      };
      if (evt.type === 'chunk' && evt.text) {
        onChunk(evt.text);
      } else if (evt.type === 'error') {
        throw new Error(evt.message || 'เกิดข้อผิดพลาดระหว่างประมวลผล');
      }
    }
  }
}
