import { LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export type AppView = 'encyclopedia' | 'scan' | 'garden' | 'assistant';

interface NavbarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: 'encyclopedia', label: 'สารานุกรม' },
  { id: 'scan', label: 'สแกน AI' },
  { id: 'garden', label: 'สวนของฉัน' },
  { id: 'assistant', label: 'ผู้ช่วยดูแล' },
];

export function Navbar({ activeView, onNavigate }: NavbarProps) {
  const { firebaseUser, loading, signInWithGoogle, logout } = useAuth();

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#E4DDD0] bg-[#FBF9F5]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Single-line Wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('encyclopedia')}
            className="font-serif text-lg font-semibold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#14532D]"
          >
            3Vor Botanica AI
          </button>

          {/* Zone 2: Concise single-line text nav links */}
          <nav
            aria-label="เมนูหลัก"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E]"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#14532D] ${
                    isActive
                      ? 'text-[#14532D] font-semibold'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[15px] h-[2px] bg-[#14532D]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {loading ? (
              <span className="text-xs text-[#78716C] whitespace-nowrap">กำลังตรวจสอบ...</span>
            ) : firebaseUser ? (
              <div className="flex items-center gap-3">
                <span className="hidden sm:inline max-w-[140px] truncate text-xs font-medium text-[#44403C]">
                  {firebaseUser.displayName || firebaseUser.email}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#D6CEBE] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F3EFE7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  ออกจากระบบ
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={signInWithGoogle}
                className="rounded-md bg-[#14532D] px-4 py-2 text-xs font-medium text-white hover:bg-[#114224] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                เข้าสู่ระบบ
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile compact bottom bar (< 15% mobile viewport height) */}
      <nav
        aria-label="เมนูมือถือ"
        className="fixed inset-x-0 bottom-0 z-30 flex md:hidden h-14 items-center justify-around border-t border-[#E4DDD0] bg-[#FBF9F5]/95 backdrop-blur-sm px-2"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`flex h-11 items-center px-3 text-xs whitespace-nowrap shrink-0 cursor-pointer ${
                isActive ? 'font-semibold text-[#14532D] underline underline-offset-4' : 'text-[#57534E]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </>
  );
}
