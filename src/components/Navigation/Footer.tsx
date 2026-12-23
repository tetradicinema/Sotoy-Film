import React from 'react';
import { Clapperboard, Star, Info, Shield, Scale, Briefcase, HelpCircle, ScrollText, Instagram, Cookie, ClipboardList, Trophy, UserPlus } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SmartLink } from '../Common/SmartLink';
import TikTokIcon from '../Common/TikTokIcon';
import { buildCategoryPath } from '../../utils/entityPaths';

export const Footer: React.FC = () => {
  const { navigateTo, currentView, setCookieSettingsOpen } = useApp();

  return (
    <footer id="main-footer" className="bg-[#0A0A0A] border-t border-white/[0.08] pt-12 pb-8 mt-16 text-slate-400 text-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-8">
          {/* Brand Col */}
          <div className="lg:col-span-2 space-y-2">
            <SmartLink
              to="/"
              className="flex items-center cursor-pointer inline-flex group -ml-1"
            >
              <img
                src="/sotoy-logo-full.webp"
                alt="Sotoy Film — Pop-Culture & Cinema"
                width="800"
                height="292"
                className="h-16 md:h-20 w-auto object-contain transition-all duration-300 group-hover:scale-[1.015] group-hover:opacity-90"
              />
            </SmartLink>

            <p className="text-slate-400 text-xs leading-relaxed max-w-sm">
              Platform media & jejaring sosial film pop-culture independen. Mengulas film, serial, animation, cinema gear, dan studi filmmaking dengan sistem penilaian jujur <strong>Skor Sotoy (Skala 1-10)</strong>.
            </p>

            <p className="text-slate-400 text-[10px] leading-relaxed max-w-sm">
              Film database ini memakai TMDB API, tetapi tidak didukung atau disertifikasi oleh TMDB.
            </p>

            <div className="flex items-center gap-2 pt-2">
              <span className="bg-[#171717] border border-white/[0.08] text-slate-300 text-[10px] font-semibold px-2.5 py-1 rounded-md">
                ★ Skor Sotoy 1-10
              </span>
              <span className="bg-[#171717] border border-white/[0.08] text-slate-300 text-[10px] font-semibold px-2.5 py-1 rounded-md">
                Komunitas Terbuka
              </span>
            </div>

            <div className="flex items-center gap-3 pt-1">
              <a
                href="https://www.instagram.com/sotoyfilm.id"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-slate-400 hover:text-[#FF2E7E] transition-colors text-[11px] font-semibold"
              >
                <Instagram className="w-3.5 h-3.5" />
                <span>Instagram</span>
              </a>
              <a
                href="https://www.tiktok.com/@sotoyfilmid"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-slate-400 hover:text-[#FF2E7E] transition-colors text-[11px] font-semibold"
              >
                <TikTokIcon className="w-3.5 h-3.5" size={14} />
                <span>TikTok</span>
              </a>
            </div>
          </div>

          {/* Nav Col 1: Kategori */}
          <div className="space-y-2">
            <h4 className="font-semibold text-white uppercase tracking-wider text-xs font-mono">
              Kategori Artikel
            </h4>
            <ul className="space-y-0">
              <li>
                <SmartLink
                  to={buildCategoryPath('movies')}
                  className="hover:text-white transition-colors py-2"
                >
                  Movies (News, Lists, Reviews)
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to={buildCategoryPath('series')}
                  className="hover:text-white transition-colors py-2"
                >
                  Series (News, Lists, Reviews)
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to={buildCategoryPath('animation')}
                  className="hover:text-white transition-colors py-2"
                >
                  Animation (News, Lists)
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to={buildCategoryPath('cinema-gear')}
                  className="hover:text-white transition-colors py-2"
                >
                  Cinema Gear (News & Reviews)
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to={buildCategoryPath('film-studies')}
                  className="hover:text-white transition-colors py-2"
                >
                  Film Studies (Producing - Post)
                </SmartLink>
              </li>
            </ul>
          </div>

          {/* Nav Col 2: Fitur Utama */}
          <div className="space-y-2">
            <h4 className="font-semibold text-white uppercase tracking-wider text-xs font-mono">
              Fitur Interaktif
            </h4>
            <ul className="space-y-0">
              <li>
                <SmartLink
                  to="/film-database"
                  className="hover:text-white transition-colors flex items-center gap-1.5 py-2"
                >
                  <Star className="w-3.5 h-3.5 text-slate-400" />
                  <span>Rating Film (Skor Sotoy)</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/rekomendasi-film"
                  className="hover:text-white transition-colors py-2"
                >
                  Watch Next
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/komunitas"
                  className="hover:text-white transition-colors py-2"
                >
                  Live Feed Buzz Sotoy
                </SmartLink>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('user-profile')}
                  className="hover:text-white transition-colors py-2"
                >
                  Profil & Dashboard Saya
                </button>
              </li>
              <li>
                <button
                  onClick={() => navigateTo('write-article')}
                  className="hover:text-white transition-colors py-2"
                >
                  Portal Penulis Sotoy
                </button>
              </li>
            </ul>
          </div>

          {/* Nav Col 3: Informasi & Legal */}
          <div className="space-y-2">
            <h4 className="font-semibold text-white uppercase tracking-wider text-xs font-mono">
              Informasi & Legalitas
            </h4>
            <ul className="space-y-0">
              <li>
                <SmartLink
                  to="/tentang-kami"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'about-us' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <Info className="w-3.5 h-3.5 text-slate-400" />
                  <span>Tentang Kami (About Us)</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/pedoman-redaksi"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'editorial-guidelines' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <ScrollText className="w-3.5 h-3.5 text-slate-400" />
                  <span>Pedoman Redaksi</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/panduan"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'faq-guide' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
                  <span>Panduan Lengkap (FAQ)</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/kriteria-kritikus"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'critic-criteria' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5 text-slate-400" />
                  <span>Kriteria Kritikus</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/panduan-leaderboard"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'panduan-leaderboard' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5 text-slate-400" />
                  <span>Panduan Skor & Leaderboard</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/gabung-kritikus"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'critic-submission' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5 text-slate-400" />
                  <span>Gabung Jadi Kritikus</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/kebijakan-privasi"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'privacy-policy' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <Shield className="w-3.5 h-3.5 text-slate-400" />
                  <span>Kebijakan Privasi</span>
                </SmartLink>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setCookieSettingsOpen(true)}
                  className="hover:text-white transition-colors flex items-center gap-1.5 py-2"
                >
                  <Cookie className="w-3.5 h-3.5 text-slate-400" />
                  <span>Pengaturan cookie</span>
                </button>
              </li>
              <li>
                <SmartLink
                  to="/syarat-ketentuan"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'terms-conditions' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <Scale className="w-3.5 h-3.5 text-slate-400" />
                  <span>Syarat & Ketentuan</span>
                </SmartLink>
              </li>
              <li>
                <SmartLink
                  to="/kontak-bisnis"
                  className={`hover:text-white transition-colors flex items-center gap-1.5 py-2 ${
                    currentView === 'business-inquiries' ? 'text-[#FF2E7E] font-semibold' : ''
                  }`}
                >
                  <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                  <span>Kemitraan & Bisnis</span>
                </SmartLink>
              </li>
            </ul>


          </div>
        </div>

        {/* BOTTOM MENU NAVIGATION BAR */}
        <div id="footer-bottom-menu" className="pt-6 border-t border-white/[0.08]">
          <div className="bg-[#171717] border border-white/[0.08] rounded-xl p-3 flex flex-wrap items-center justify-center sm:justify-between gap-3 text-xs">
            <div className="text-slate-400 font-semibold flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#FF2E7E]" />
              <span>Menu Bawah / Quick Links:</span>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
              <SmartLink
                id="bottom-menu-about"
                to="/tentang-kami"
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-xs font-semibold ${
                  currentView === 'about-us'
                    ? 'bg-[#FF2E7E] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Info className="w-3.5 h-3.5" />
                <span>About Us</span>
              </SmartLink>

              <SmartLink
                id="bottom-menu-guide"
                to="/panduan"
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-xs font-semibold ${
                  currentView === 'faq-guide'
                    ? 'bg-[#FF2E7E] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Panduan</span>
              </SmartLink>

              <SmartLink
                id="bottom-menu-privacy"
                to="/kebijakan-privasi"
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-xs font-semibold ${
                  currentView === 'privacy-policy'
                    ? 'bg-[#FF2E7E] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Privacy Policy</span>
              </SmartLink>

              <SmartLink
                id="bottom-menu-terms"
                to="/syarat-ketentuan"
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-xs font-semibold ${
                  currentView === 'terms-conditions'
                    ? 'bg-[#FF2E7E] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                <span>Terms and Conditions</span>
              </SmartLink>

              <SmartLink
                id="bottom-menu-business"
                to="/kontak-bisnis"
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-xs font-semibold ${
                  currentView === 'business-inquiries'
                    ? 'bg-[#FF2E7E] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>Business Inquiries</span>
              </SmartLink>
            </div>
          </div>
        </div>

        {/* Sponsor space & copyright */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-slate-400 text-[11px]">
          <div>
            © {new Date().getFullYear()} <strong className="text-slate-300 font-semibold">Sotoy Film</strong>. All rights reserved. Bebas berpendapat, tetap santun.
          </div>
          <div className="flex items-center gap-4">
            <SmartLink
              to="/kontak-bisnis"
              className="hover:text-white transition-colors py-2"
            >
              Slot Iklan & Kemitraan: admin.sotoyfilm@gmail.com
            </SmartLink>
            <span>•</span>
            <span>Jakarta, Indonesia</span>
          </div>
        </div>
      </div>
    </footer>
  );
};
