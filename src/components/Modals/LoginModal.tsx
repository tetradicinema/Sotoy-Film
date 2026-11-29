import React, { useState, useEffect } from 'react';
import { X, LogIn, User as UserIcon, Mail, Lock, UserPlus, AlertTriangle, Check, Loader2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { normalizeHandle, validateHandle } from '../../utils/handleHelpers';

export const LoginModal: React.FC = () => {
  const { 
    loginModalOpen, 
    setLoginModalOpen, 
    authModalMode,
    setAuthModalMode,
    logout, 
    signInWithEmail, 
    signUpWithEmail, 
    signInWithGoogle,
    showToast,
    getLastAuthErrorCode,
    clearAuthError,
    isHandleAvailable,
    generateUniqueHandle,
  } = useApp();

  // Email Auth States
  const [isSignUp, setIsSignUp] = useState(authModalMode === 'register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [loading, setLoading] = useState(false);
  const [showRestrictedWarning, setShowRestrictedWarning] = useState(false);
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);

  // AppContext can force the register tab (e.g. Google login without a profile).
  useEffect(() => {
    setIsSignUp(authModalMode === 'register');
  }, [authModalMode]);

  // Real-time handle uniqueness feedback state
  const [handleStatus, setHandleStatus] = useState<{
    checking: boolean;
    available?: boolean;
    message?: string;
  } | null>(null);

  useEffect(() => {
    if (!isSignUp) {
      setHandleStatus(null);
      return;
    }
    const trimmed = handle.trim();
    if (!trimmed) {
      setHandleStatus(null);
      return;
    }

    const clean = normalizeHandle(trimmed);
    const validation = validateHandle(clean);
    if (!validation.isValid) {
      setHandleStatus({
        checking: false,
        available: false,
        message: validation.error,
      });
      return;
    }

    setHandleStatus({ checking: true });
    const timer = setTimeout(async () => {
      try {
        const res = await isHandleAvailable(clean);
        setHandleStatus({
          checking: false,
          available: res.available,
          message: res.available ? `Handle ${clean} tersedia!` : (res.reason || `Handle ${clean} sudah digunakan oleh pengguna lain.`),
        });
      } catch {
        setHandleStatus(null);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [handle, isSignUp, isHandleAvailable]);

  if (!loginModalOpen) return null;

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErrorMessage(null);
    if (!email.trim() || !password.trim()) {
      setAuthErrorMessage('Email dan password wajib diisi.');
      showToast('Email dan password wajib diisi.');
      return;
    }

    if (password.length < 6) {
      setAuthErrorMessage('Password minimal berukuran 6 karakter.');
      showToast('Password minimal berukuran 6 karakter.');
      return;
    }

    setLoading(true);
    setShowRestrictedWarning(false);
    clearAuthError();
    try {
      if (isSignUp) {
        if (!name.trim()) {
          setAuthErrorMessage('Nama Lengkap wajib diisi.');
          showToast('Nama Lengkap wajib diisi.');
          setLoading(false);
          return;
        }

        let customHandle = '';
        if (handle.trim()) {
          const clean = normalizeHandle(handle);
          const validation = validateHandle(clean);
          if (!validation.isValid) {
            setAuthErrorMessage(validation.error || 'Format handle tidak valid.');
            showToast(validation.error || 'Format handle tidak valid.');
            setLoading(false);
            return;
          }
          const check = await isHandleAvailable(clean);
          if (!check.available) {
            const errorMsg = check.reason || `Handle ${clean} sudah digunakan oleh pengguna lain. Silakan pilih handle yang berbeda.`;
            setAuthErrorMessage(errorMsg);
            showToast(errorMsg);
            setLoading(false);
            return;
          }
          customHandle = clean;
        } else {
          customHandle = await generateUniqueHandle(name.trim() || email.split('@')[0]);
        }

        const success = await signUpWithEmail(email, password, name, customHandle);
        if (success) {
          setEmail('');
          setPassword('');
          setName('');
          setHandle('');
          setHandleStatus(null);
          setShowRestrictedWarning(false);
          setAuthErrorMessage(null);
        } else {
          const errCode = getLastAuthErrorCode();
          if (errCode === 'auth/admin-restricted-operation' || errCode === 'auth/operation-not-allowed') {
            setShowRestrictedWarning(true);
          } else if (errCode === 'auth/email-already-in-use') {
            setAuthErrorMessage('Email sudah terdaftar. Silakan beralih ke Masuk dengan Email.');
          } else {
            setAuthErrorMessage('Gagal mendaftar. Mohon periksa kembali format email dan password Anda.');
          }
        }
      } else {
        const success = await signInWithEmail(email, password);
        if (success) {
          setShowRestrictedWarning(false);
          setAuthErrorMessage(null);
        } else {
          const errCode = getLastAuthErrorCode();
          if (errCode === 'auth/admin-restricted-operation' || errCode === 'auth/operation-not-allowed') {
            setShowRestrictedWarning(true);
          } else if (errCode === 'auth/invalid-credential' || errCode === 'auth/wrong-password' || errCode === 'auth/user-not-found') {
            setAuthErrorMessage('Email atau password salah. Jika Anda belum memiliki akun, silakan klik "Daftar dengan Email" di bawah.');
          } else {
            setAuthErrorMessage('Gagal masuk. Mohon periksa email dan password atau masuk dengan Google.');
          }
        }
      }
    } catch (err: any) {
      console.error(err);
      const errCode = err?.code || getLastAuthErrorCode();
      if (errCode === 'auth/admin-restricted-operation' || errCode === 'auth/operation-not-allowed') {
        setShowRestrictedWarning(true);
      } else {
        setShowRestrictedWarning(false);
        setAuthErrorMessage(err?.message || 'Gagal masuk. Mohon coba lagi.');
        showToast(err?.message || 'Gagal masuk. Mohon coba lagi.', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      id="login-modal-backdrop"
      className="fixed inset-0 z-50 bg-[#0A0A0A]/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
    >
      <div
        id="login-modal-container"
        className="bg-[#171717] border border-white/10 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl relative animate-in zoom-in-95 duration-200"
      >
        {/* Modal Header */}
        <div className="bg-[#171717] p-5 border-b border-white/[0.08] flex items-center justify-between relative">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-center text-[#FF2E7E]">
              {isSignUp ? (
                <UserPlus className="w-5 h-5 text-[#FF2E7E]" />
              ) : (
                <LogIn className="w-5 h-5 text-[#FF2E7E]" />
              )}
            </div>
            <div>
              <h3 className="font-display font-bold text-white text-base leading-tight">
                {isSignUp ? 'Daftar Akun Baru' : 'Masuk ke Sotoy Film'}
              </h3>
              <p className="text-slate-400 text-xs mt-0.5">
                Beri skor ulasan film, komentar artikel, dan kumpul bareng cinephile
              </p>
            </div>
          </div>

          <button
            id="close-login-modal-btn"
            onClick={() => setLoginModalOpen(false)}
            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-4">
          
          {/* Primary 1-Click Google Sign In */}
          <div className="space-y-2">
            {(() => {
              const googleLabel = isSignUp ? 'Daftar dengan Google' : 'Masuk dengan Google';
              return (
                <button
                  id="google-signin-btn"
                  type="button"
                  disabled={loading}
                  aria-label={googleLabel}
                  onClick={async () => {
                    setLoading(true);
                    setShowRestrictedWarning(false);
                    setAuthErrorMessage(null);
                    try {
                      const success = await signInWithGoogle(isSignUp ? 'register' : 'login');
                      if (!success) {
                        const errCode = getLastAuthErrorCode();
                        if (errCode === 'auth/popup-blocked') {
                          setAuthErrorMessage('Popup Google diblokir oleh browser. Harap izinkan popup di pengaturan browser Anda.');
                        } else if (errCode === 'auth/popup-closed-by-user') {
                          setAuthErrorMessage('Jendela masuk Google ditutup sebelum selesai.');
                        } else if (errCode === 'auth/unauthorized-domain') {
                          setAuthErrorMessage('Domain ini belum terdaftar di Firebase Authorized Domains.');
                        } else if (errCode === 'resource-exhausted') {
                          setAuthErrorMessage('Kuota harian Firebase tercapai (Spark Tier). Sistem menggunakan sesi lokal.');
                        } else if (errCode) {
                          setAuthErrorMessage(`Gagal masuk dengan Google (${errCode}).`);
                        }
                      }
                    } catch (err: any) {
                      console.error(err);
                      setAuthErrorMessage(err?.message || 'Gagal masuk dengan Google.');
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="w-full py-2.5 px-4 rounded-lg text-sm font-medium text-[#1F1F1F] bg-[#F8FAFD] border border-[#DADCE0] hover:bg-[#F1F3F4] transition-all flex items-center justify-center gap-3 cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4285F4] focus-visible:ring-offset-2 focus-visible:ring-offset-[#171717] disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <svg
                    className="h-5 w-5 shrink-0"
                    viewBox="0 0 48 48"
                    width="20"
                    height="20"
                    aria-hidden="true"
                  >
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  <span>{googleLabel}</span>
                </button>
              );
            })()}
          </div>

          <div className="relative my-3 flex py-1 items-center">
            <div className="flex-grow border-t border-white/[0.08]"></div>
            <span className="flex-shrink mx-3 text-[10px] text-slate-500 uppercase tracking-wider font-mono">atau dengan Email</span>
            <div className="flex-grow border-t border-white/[0.08]"></div>
          </div>

          <form onSubmit={handleSubmitAuth} className="space-y-3.5">
            {isSignUp && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Nama Lengkap <span className="text-[#FF2E7E]">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                      <UserIcon className="w-4 h-4" />
                    </div>
                    <input
                      id="signup-name-input"
                      type="text"
                      required
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="Contoh: Budi Cinephile"
                      className="w-full bg-black/40 border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-300">
                      Username / Handle (@)
                    </label>
                    <span className="text-[10px] text-slate-400 font-mono">Unik & berbeda</span>
                  </div>
                  <input
                    id="signup-handle-input"
                    type="text"
                    value={handle}
                    onChange={e => setHandle(e.target.value)}
                    placeholder="Contoh: @budisuka_film"
                    className={`w-full bg-black/40 border rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none transition-colors ${
                      handleStatus?.available === true
                        ? 'border-emerald-500/60 focus:border-emerald-400'
                        : handleStatus?.available === false
                        ? 'border-rose-500/60 focus:border-rose-400'
                        : 'border-white/10 focus:border-[#FF2E7E]'
                    }`}
                  />
                  {handleStatus?.checking ? (
                    <div className="flex items-center gap-1.5 mt-1 text-[11px] text-slate-400 font-mono">
                      <Loader2 className="w-3 h-3 animate-spin text-[#FF2E7E]" />
                      <span>Memeriksa keunikan handle...</span>
                    </div>
                  ) : handleStatus?.available === true ? (
                    <div className="flex items-center gap-1.5 mt-1 text-[11px] text-emerald-400 font-mono">
                      <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span>{handleStatus.message}</span>
                    </div>
                  ) : handleStatus?.available === false ? (
                    <div className="flex items-center gap-1.5 mt-1 text-[11px] text-rose-400 font-mono">
                      <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" />
                      <span>{handleStatus.message}</span>
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-500 mt-1 font-mono">
                      Boleh dikosongkan (akan dibuatkan unik otomatis).
                    </p>
                  )}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Alamat Email <span className="text-[#FF2E7E]">*</span>
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  id="auth-email-input"
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full bg-black/40 border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Kata Sandi (Password) <span className="text-[#FF2E7E]">*</span>
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="auth-password-input"
                  type="password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  className="w-full bg-black/40 border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                />
              </div>
            </div>

            {authErrorMessage && !showRestrictedWarning && (
              <div className="bg-red-950/40 border border-red-500/40 rounded-lg p-3 text-left flex items-start gap-2.5 animate-in slide-in-from-top-2 duration-200">
                <AlertTriangle className="w-4 h-4 mt-0.5 text-red-400 flex-shrink-0" />
                <div className="flex-1">
                  <p className="text-xs font-semibold text-red-300">Gagal Masuk</p>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">{authErrorMessage}</p>
                </div>
              </div>
            )}

            {showRestrictedWarning && (
              <div className="bg-amber-950/40 border border-amber-500/30 rounded-lg p-3 text-left space-y-2.5 animate-in slide-in-from-top-2 duration-200">
                <div className="flex items-start gap-2 text-amber-400">
                  <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs font-semibold">Pendaftaran Email Dibatasi oleh Firebase</p>
                    <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                      Metode Email/Password belum diaktifkan di Firebase Console (<span className="text-amber-300 font-mono">auth/admin-restricted-operation</span>).
                    </p>
                  </div>
                </div>
                <div className="text-[11px] text-center pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      setLoading(true);
                      try {
                        await signInWithGoogle(isSignUp ? 'register' : 'login');
                      } finally {
                        setLoading(false);
                      }
                    }}
                    className="text-xs font-semibold text-[#FF2E7E] hover:underline cursor-pointer"
                  >
                    {isSignUp ? 'Daftar dengan Google' : 'Masuk dengan Google'}
                  </button>
                </div>
              </div>
            )}

            <button
              id="auth-submit-btn"
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold text-white bg-[#FF2E7E] hover:bg-[#e0266e] transition-all flex items-center justify-center gap-1.5 shadow-md shadow-sm active:scale-[0.98] cursor-pointer"
            >
              {loading ? (
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : isSignUp ? (
                <>
                  <UserPlus className="w-3.5 h-3.5" />
                  Daftar dengan Email
                </>
              ) : (
                <>
                  <LogIn className="w-3.5 h-3.5" />
                  Masuk dengan Email
                </>
              )}
            </button>

            <div className="text-center pt-1">
              <button
                id="toggle-signup-mode-btn"
                type="button"
                onClick={() => {
                  const nextMode = !isSignUp;
                  setIsSignUp(nextMode);
                  setAuthModalMode(nextMode ? 'register' : 'login');
                  setShowRestrictedWarning(false);
                  setAuthErrorMessage(null);
                  clearAuthError();
                }}
                className="text-xs text-[#FF2E7E] hover:underline cursor-pointer"
              >
                {isSignUp ? 'Sudah punya akun? Masuk dengan Email' : 'Belum punya akun? Daftar dengan Email'}
              </button>
            </div>
          </form>

          <div className="pt-2 text-center border-t border-white/[0.08]">
            <button
              id="continue-as-guest-btn"
              onClick={() => {
                setLoginModalOpen(false);
                logout();
              }}
              className="text-xs text-slate-400 hover:text-white transition-colors py-1 px-3 rounded-lg hover:bg-white/[0.05]"
            >
              Tetap Jelajah Sebagai Pengunjung (Visitor)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
