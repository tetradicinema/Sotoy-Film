import React, { useState } from 'react';
import {
  Briefcase,
  TrendingUp,
  Mail,
  Phone,
  Send,
  Award,
  Film,
  Camera,
  CheckCircle2,
  BadgeDollarSign,
  ArrowRight,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AdBannerSlot } from '../Common/AdBannerSlot';
import { SmartLink } from '../Common/SmartLink';
import {
  BUSINESS_COLLABORATION_FORMATS,
  BUSINESS_INQUIRIES_H1,
  BUSINESS_INQUIRIES_INTRO,
  BUSINESS_POLICY_SECTION,
} from '../../content/aboutPages';

const PARTNERSHIP_TYPE_LABELS: Record<string, string> = {
  screening: 'Special Community Screening & Premiere',
  editorial: 'Sponsored Article & Filmmaker Interview',
  display_ads: 'Display Banner Ads (Leaderboard & Sidebar)',
  gear_review: 'Cinema Gear Testing & Hardware Review',
  media_partner: 'Official Media Partner Festival Sinema',
  custom: 'Program Kustom / Lainnya',
};

/** Icon and accent per collaboration format, keyed by the shared content id. */
const FORMAT_STYLES: Record<string, { icon: React.ReactNode; accent: string; hover: string }> = {
  screening: {
    icon: <Film className="w-5 h-5" />,
    accent: 'bg-[#FF2E7E]/10 text-[#FF2E7E]',
    hover: 'hover:border-[#FF2E7E]/50',
  },
  editorial: {
    icon: <Award className="w-5 h-5" />,
    accent: 'bg-[#FF2E7E]/10 text-[#FF2E7E]',
    hover: 'hover:border-[#FF2E7E]/50',
  },
  display: {
    icon: <TrendingUp className="w-5 h-5" />,
    accent: 'bg-[#FF2E7E]/10 text-[#FF2E7E]',
    hover: 'hover:border-[#FF2E7E]/50',
  },
  gear: {
    icon: <Camera className="w-5 h-5" />,
    accent: 'bg-purple-500/10 text-purple-400',
    hover: 'hover:border-purple-400/50',
  },
};

export const BusinessInquiriesPage: React.FC = () => {
  const { showToast, navigateTo } = useApp();

  const [formState, setFormState] = useState({
    companyName: '',
    contactName: '',
    email: '',
    phone: '',
    partnershipType: 'screening',
    estimatedTimeline: '',
    message: '',
  });

  const [isSubmitted, setIsSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.companyName || !formState.contactName || !formState.email || !formState.message) {
      showToast('Mohon lengkapi formulir kemitraan sebelum mengirimkan proposal.');
      return;
    }

    const subject = `Brief kerja sama: ${formState.companyName}`;
    const body = [
      `Nama perusahaan/brand/PH: ${formState.companyName}`,
      `Nama kontak: ${formState.contactName}`,
      `Email: ${formState.email}`,
      `Telepon/WhatsApp: ${formState.phone || '-'}`,
      `Jenis kolaborasi: ${PARTNERSHIP_TYPE_LABELS[formState.partnershipType] || formState.partnershipType}`,
      `Estimasi waktu: ${formState.estimatedTimeline || '-'}`,
      '',
      'Pesan:',
      formState.message,
    ].join('\n');

    window.location.href = `mailto:admin.sotoyfilm@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

    setIsSubmitted(true);
    showToast('Aplikasi email kamu akan terbuka. Kirim emailnya dari sana.');
  };

  return (
    <div id="business-inquiries-page" className="min-h-screen py-10">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        
        {/* Header Hero */}
        <div className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FF2E7E]/10 border border-[#FF2E7E]/30 text-[#FF2E7E] text-xs font-black uppercase tracking-wider">
            <Briefcase className="w-3.5 h-3.5" />
            <span>Kemitraan & Iklan</span>
          </div>

          <h1 className="font-display font-black text-3xl sm:text-5xl text-white tracking-tight leading-tight">
            {BUSINESS_INQUIRIES_H1}
          </h1>

          <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
            {BUSINESS_INQUIRIES_INTRO}
          </p>
        </div>

        {/* Global Page Ad Banner */}
        <AdBannerSlot variant="leaderboard" />

        {/* 4 Partnership Pillars */}
        <div className="space-y-6">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <h2 className="font-display font-black text-2xl sm:text-3xl text-white">
              Solusi & Format Kolaborasi
            </h2>
            <p className="text-slate-400 text-xs sm:text-sm">
              Format kerja sama yang bisa dibahas. Semua konten berbayar diberi label sponsor.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {BUSINESS_COLLABORATION_FORMATS.map(format => {
              const style = FORMAT_STYLES[format.id];
              return (
                <div
                  key={format.id}
                  className={`bg-[#171717] border border-slate-800 rounded-3xl p-6 space-y-3 ${style.hover} transition-colors shadow-lg`}
                >
                  <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${style.accent}`}>
                    {style.icon}
                  </div>
                  <h3 className="font-display font-black text-lg text-white">
                    {format.heading}
                  </h3>
                  <p className="text-slate-300 text-xs leading-relaxed">
                    {format.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sponsor, affiliate & independence policy */}
        <section className="bg-[#171717] border border-slate-800 rounded-3xl p-6 sm:p-10 space-y-5 shadow-lg relative overflow-hidden">
          <div className="absolute top-0 right-0 w-72 h-72 bg-[#FF2E7E]/10 rounded-full blur-3xl pointer-events-none" />

          <h2 className="font-display font-black text-2xl sm:text-3xl text-white flex items-center gap-3">
            <BadgeDollarSign className="w-6 h-6 text-[#FF2E7E] shrink-0" />
            <span>{BUSINESS_POLICY_SECTION.heading}</span>
          </h2>

          {(BUSINESS_POLICY_SECTION.paragraphs ?? []).map(paragraph => (
            <p key={paragraph} className="text-slate-300 text-sm sm:text-base leading-relaxed">
              {paragraph}
            </p>
          ))}

          <ul className="space-y-2 text-slate-300 text-sm sm:text-base leading-relaxed">
            {(BUSINESS_POLICY_SECTION.bullets ?? []).map(bullet => (
              <li key={bullet} className="flex gap-2.5">
                <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[#FF2E7E] shrink-0" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>

          {(BUSINESS_POLICY_SECTION.links ?? []).map(link => (
            <SmartLink
              key={link.href}
              to={link.href}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800/80 border border-slate-700 hover:border-[#FF2E7E]/60 text-slate-200 hover:text-white text-xs font-semibold transition-colors"
            >
              <span>{link.label}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </SmartLink>
          ))}
        </section>

        {/* Business Inquiry Form */}
        <div className="bg-[#171717] border border-slate-800 rounded-3xl p-6 sm:p-10 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 right-0 w-80 h-80 bg-[#FF2E7E]/10 rounded-full blur-3xl pointer-events-none" />

          <div className="max-w-2xl mb-8 space-y-2">
            <h2 className="font-display font-black text-2xl sm:text-3xl text-white">
              Kirim brief kerja sama
            </h2>
            <p className="text-slate-400 text-xs sm:text-sm">
              Kami membalas lewat email.
            </p>
          </div>

          {isSubmitted ? (
            <div className="p-8 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-4">
              <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
              <h3 className="font-display font-black text-xl text-white">
                Brief siap dikirim
              </h3>
              <p className="text-slate-300 text-xs sm:text-sm max-w-md mx-auto leading-relaxed">
                Aplikasi email kamu sudah terbuka dengan brief ini. Kirim emailnya dari sana agar brief sampai ke tim Sotoy Film.
              </p>
              <button
                type="button"
                onClick={() => setIsSubmitted(false)}
                className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs"
              >
                Kirim Brief Lainnya
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">
                    Nama Perusahaan / Brand / PH Film <span className="text-[#FF2E7E]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.companyName}
                    onChange={e => setFormState({ ...formState, companyName: e.target.value })}
                    placeholder="Contoh: Palari Films / Sony Cine"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">
                    Nama Kontak PIC <span className="text-[#FF2E7E]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.contactName}
                    onChange={e => setFormState({ ...formState, contactName: e.target.value })}
                    placeholder="Nama lengkap Anda"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">
                    Alamat Email Bisnis <span className="text-[#FF2E7E]">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={formState.email}
                    onChange={e => setFormState({ ...formState, email: e.target.value })}
                    placeholder="partner@company.com"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">
                    Nomor Telepon / WhatsApp
                  </label>
                  <input
                    type="tel"
                    value={formState.phone}
                    onChange={e => setFormState({ ...formState, phone: e.target.value })}
                    placeholder="+62 812-xxxx-xxxx"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">
                    Jenis Kolaborasi Kemitraan
                  </label>
                  <select
                    value={formState.partnershipType}
                    onChange={e => setFormState({ ...formState, partnershipType: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#FF2E7E]"
                  >
                    <option value="screening">Special Community Screening & Premiere</option>
                    <option value="editorial">Sponsored Article & Filmmaker Interview</option>
                    <option value="display_ads">Display Banner Ads (Leaderboard & Sidebar)</option>
                    <option value="gear_review">Cinema Gear Testing & Hardware Review</option>
                    <option value="media_partner">Official Media Partner Festival Sinema</option>
                    <option value="custom">Program Kustom / Lainnya</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-300">
                    Estimasi Waktu Pelaksanaan
                  </label>
                  <input
                    type="text"
                    value={formState.estimatedTimeline}
                    onChange={e => setFormState({ ...formState, estimatedTimeline: e.target.value })}
                    placeholder="Contoh: Kuartal 4 2026 / Bulan Depan"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300">
                  Rincian Brief <span className="text-[#FF2E7E]">*</span>
                </label>
                <textarea
                  required
                  rows={4}
                  value={formState.message}
                  onChange={e => setFormState({ ...formState, message: e.target.value })}
                  placeholder="Ceritakan gambaran kampanye film atau brand Anda, target audiens, serta ekspektasi output kolaborasi bersama Sotoy Film..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl p-4 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF2E7E] resize-none"
                />
              </div>

              <div className="flex items-center justify-between flex-wrap gap-4 pt-2">
                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#FF2E7E]" />
                  <span>Atau email langsung ke: <strong>admin.sotoyfilm@gmail.com</strong></span>
                </div>

                <button
                  type="submit"
                  className="px-8 py-3 rounded-xl bg-gradient-to-r from-[#FF2E7E] to-[#FF2E7E] hover:brightness-110 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-[#FF2E7E]/20 transition-transform active:scale-95"
                >
                  <span>Kirim Brief</span>
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Office & Direct Contact Bar */}
        <div className="p-6 rounded-3xl bg-slate-900/60 border border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div>
            <div className="font-bold text-white mb-0.5">Sotoy Film</div>
            <div>Kontak langsung</div>
          </div>
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#FF2E7E]" />
              <span className="text-slate-300 font-medium">admin.sotoyfilm@gmail.com</span>
            </div>
            <div className="flex items-center gap-2">
              <Phone className="w-4 h-4 text-[#FF2E7E]" />
              <span className="text-slate-300 font-medium">+62 882-7124-7746</span>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
