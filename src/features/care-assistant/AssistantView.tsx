import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Send } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, streamChatMessage } from '../../lib/api';
import type { ChatMessageItem, ChatSessionItem, GardenItem } from '../../types/botanica';

interface AssistantViewProps {
  pendingGardenContext: GardenItem | null;
  pendingPlantPrompt: string | null;
  onClearPendingContext: () => void;
}

const STARTER_PROMPTS = [
  'ช่วงหน้าฝนในไทย ควรปรับสูตรดินมอนสเตอร่าอย่างไรไม่ให้รากเน่า',
  'ใบล่างของไม้ในห้องแอร์เริ่มเหลือง เกิดจากสาเหตุใดได้บ้าง',
  'วิธีกำจัดเพลี้ยแป้งแบบปลอดภัยสำหรับไม้ประดับในคอนโด',
];

export function AssistantView({
  pendingGardenContext,
  pendingPlantPrompt,
  onClearPendingContext,
}: AssistantViewProps) {
  const { firebaseUser, loading: authLoading, signInWithGoogle } = useAuth();

  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [gardenItems, setGardenItems] = useState<GardenItem[]>([]);
  const [selectedGardenId, setSelectedGardenId] = useState<string>('');

  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const loadInitialData = useCallback(async () => {
    if (!firebaseUser) return;
    setLoadingSessions(true);
    try {
      const [sessionsData, gardenData] = await Promise.all([
        apiRequest<ChatSessionItem[]>('/api/v1/ai/chats'),
        apiRequest<GardenItem[]>('/api/v1/garden'),
      ]);
      setSessions(sessionsData);
      setGardenItems(gardenData);

      if (pendingGardenContext) {
        const newSession = await apiRequest<ChatSessionItem>('/api/v1/ai/chats', {
          method: 'POST',
          body: JSON.stringify({ gardenItemId: pendingGardenContext.id }),
        });
        setSessions((prev) => [newSession, ...prev]);
        setActiveSessionId(newSession.id);
        onClearPendingContext();
      } else if (pendingPlantPrompt) {
        const newSession = await apiRequest<ChatSessionItem>('/api/v1/ai/chats', {
          method: 'POST',
          body: JSON.stringify({ title: pendingPlantPrompt.slice(0, 60) }),
        });
        setSessions((prev) => [newSession, ...prev]);
        setActiveSessionId(newSession.id);
        setInput(pendingPlantPrompt);
        onClearPendingContext();
      } else if (sessionsData.length > 0 && !activeSessionId) {
        setActiveSessionId(sessionsData[0].id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดห้องสนทนาได้');
    } finally {
      setLoadingSessions(false);
    }
  }, [
    firebaseUser,
    pendingGardenContext,
    pendingPlantPrompt,
    onClearPendingContext,
    activeSessionId,
  ]);

  useEffect(() => {
    if (!authLoading && firebaseUser) {
      void loadInitialData();
    }
  }, [authLoading, firebaseUser, loadInitialData]);

  useEffect(() => {
    if (!activeSessionId || !firebaseUser) {
      setMessages([]);
      return;
    }
    apiRequest<ChatMessageItem[]>(`/api/v1/ai/chats/${activeSessionId}/messages`)
      .then((data) => setMessages(data))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อความได้')
      );
  }, [activeSessionId, firebaseUser]);

  const handleCreateSession = async () => {
    setError(null);
    try {
      const created = await apiRequest<ChatSessionItem>('/api/v1/ai/chats', {
        method: 'POST',
        body: JSON.stringify({
          gardenItemId: selectedGardenId ? Number(selectedGardenId) : null,
        }),
      });
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setMessages([]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถสร้างห้องสนทนาได้');
    }
  };

  const sendMessageText = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || streaming) return;

    setError(null);
    let targetSessionId = activeSessionId;

    if (!targetSessionId) {
      try {
        const created = await apiRequest<ChatSessionItem>('/api/v1/ai/chats', {
          method: 'POST',
          body: JSON.stringify({
            gardenItemId: selectedGardenId ? Number(selectedGardenId) : null,
            title: trimmed.slice(0, 50),
          }),
        });
        setSessions((prev) => [created, ...prev]);
        setActiveSessionId(created.id);
        targetSessionId = created.id;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'ไม่สามารถเริ่มสนทนาได้');
        return;
      }
    }

    const tempUserMsg: ChatMessageItem = {
      id: Date.now(),
      sessionId: targetSessionId,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    const tempAssistantId = Date.now() + 1;
    const tempAssistantMsg: ChatMessageItem = {
      id: tempAssistantId,
      sessionId: targetSessionId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, tempUserMsg, tempAssistantMsg]);
    setInput('');
    setStreaming(true);

    try {
      await streamChatMessage(targetSessionId, trimmed, (chunk) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId ? { ...m, content: m.content + chunk } : m
          )
        );
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'ไม่สามารถรับคำตอบจาก AI ได้';
      setError(errMsg);
      setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
    } finally {
      setStreaming(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessageText(input);
  };

  if (!authLoading && !firebaseUser) {
    return (
      <div className="mx-auto max-w-xl rounded-lg border border-[#E4DDD0] bg-white p-10 text-center space-y-4">
        <h1 className="font-serif text-2xl font-semibold text-[#1C1917]">
          ผู้ช่วย AI ดูแลต้นไม้
        </h1>
        <p className="text-sm leading-relaxed text-[#44403C]">
          เข้าสู่ระบบด้วย Google เพื่อสนทนากับผู้เชี่ยวชาญไม้ประดับ AI แบบต่อเนื่อง
          โดยสามารถเชื่อมบริบทของต้นไม้จากสวนของคุณได้โดยตรง
        </p>
        <button
          type="button"
          onClick={signInWithGoogle}
          className="rounded-md bg-[#14532D] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#114224] transition-colors cursor-pointer"
        >
          เข้าสู่ระบบด้วย Google
        </button>
      </div>
    );
  }

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E4DDD0] pb-5">
        <p className="text-xs text-[#6B655B]">คำแนะนำเฉพาะทางสำหรับสภาพอากาศประเทศไทย</p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#1C1917]">
          ผู้ช่วยดูแลต้นไม้ AI
        </h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Sessions Sidebar */}
        <aside className="space-y-4 rounded-lg border border-[#E4DDD0] bg-white p-4 lg:col-span-4">
          <div className="space-y-2.5 border-b border-[#E4DDD0] pb-4">
            <label htmlFor="chat-garden-select" className="block text-xs font-medium text-[#44403C]">
              ผูกบริบทกับต้นไม้ในสวน (ไม่บังคับ)
            </label>
            <select
              id="chat-garden-select"
              value={selectedGardenId}
              onChange={(e) => setSelectedGardenId(e.target.value)}
              className="w-full rounded-md border border-[#D6CEBE] bg-[#FBF9F5] px-2.5 py-2 text-xs text-[#1C1917] focus:border-[#14532D] focus:outline-none"
            >
              <option value="">สนทนาทั่วไป (ไม่ระบุต้นไม้)</option>
              {gardenItems.map((g) => (
                <option key={g.id} value={String(g.id)}>
                  {g.nickname} ({g.plant?.commonNameTh || g.customPlantName || 'ไม้ประดับ'})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleCreateSession}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#14532D] px-3 py-2 text-xs font-medium text-white hover:bg-[#114224] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              เริ่มห้องสนทนาใหม่
            </button>
          </div>

          <div className="space-y-1.5 max-h-[340px] overflow-y-auto">
            <p className="text-xs font-medium text-[#6B655B]">ประวัติการสนทนา</p>
            {loadingSessions ? (
              <div className="h-10 animate-pulse rounded bg-[#F3EFE7]" />
            ) : sessions.length === 0 ? (
              <p className="py-3 text-xs text-[#78716C]">ยังไม่มีประวัติสนทนา</p>
            ) : (
              sessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                return (
                  <button
                    key={sess.id}
                    type="button"
                    onClick={() => setActiveSessionId(sess.id)}
                    className={`w-full rounded-md px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#F3EFE7] font-semibold text-[#14532D]'
                        : 'text-[#44403C] hover:bg-[#FBF9F5]'
                    }`}
                  >
                    <div className="truncate">{sess.title}</div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Chat Conversation Window */}
        <section className="flex h-[560px] flex-col rounded-lg border border-[#E4DDD0] bg-white lg:col-span-8">
          <div className="flex items-center justify-between border-b border-[#E4DDD0] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#1C1917]">
                {activeSession ? activeSession.title : 'สนทนากับผู้เชี่ยวชาญไม้ประดับ'}
              </h2>
              <p className="text-xs text-[#6B655B]">
                ตอบกลับแบบเรียลไทม์พร้อมปรับตามสภาพอากาศและเครื่องปลูกในไทย
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-4 py-6">
                <p className="text-sm text-[#57534E]">
                  เลือกคำถามเริ่มต้น หรือพิมพ์ปัญหาต้นไม้ของคุณด้านล่าง:
                </p>
                <div className="flex flex-col gap-2">
                  {STARTER_PROMPTS.map((prompt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => void sendMessageText(prompt)}
                      className="rounded-md border border-[#E4DDD0] bg-[#FBF9F5] px-4 py-2.5 text-left text-xs text-[#1C1917] hover:border-[#14532D]/40 hover:bg-[#F3EFE7] transition-colors cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-lg px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-[#14532D] text-white'
                        : 'border border-[#E4DDD0] bg-[#FBF9F5] text-[#1C1917]'
                    }`}
                  >
                    {msg.content || (streaming ? 'กำลังวิเคราะห์คำตอบ...' : '')}
                  </div>
                </div>
              ))
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="border-t border-[#9A3412]/20 bg-[#FEF2F2] px-5 py-2 text-xs text-[#9A3412]">
              {error}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-3 border-t border-[#E4DDD0] p-4"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={streaming}
              placeholder="พิมพ์คำถามเกี่ยวกับการรดน้ำ ดินปลูก หรืออาการของต้นไม้..."
              aria-label="ข้อความถึงผู้ช่วยดูแลต้นไม้"
              className="flex-1 rounded-md border border-[#D6CEBE] bg-[#FBF9F5] px-3.5 py-2.5 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#14532D] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!input.trim() || streaming}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#14532D] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#114224] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="h-4 w-4" />
              ส่ง
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
