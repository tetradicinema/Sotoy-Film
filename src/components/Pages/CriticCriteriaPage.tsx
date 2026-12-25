import React from 'react';
import { ShieldCheck, CheckCircle, Search, ScrollText } from 'lucide-react';
import { SmartLink } from '../Common/SmartLink';
import { CRITIC_CRITERIA_CONTENT } from '../../content/criticPages';

export const CriticCriteriaPage: React.FC = () => {
  const content = CRITIC_CRITERIA_CONTENT;
  const publicationSection = content.sections.find(
    section => section.id === 'kualifikasi-publikasi'
  )!;
  const individualSection = content.sections.find(
    section => section.id === 'kualifikasi-kritikus-individu'
  )!;
  const ethicsSection = content.sections.find(
    section => section.id === 'pedoman-etika-pencabutan'
  )!;
  const submissionLink = ethicsSection.links?.[0];

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 lg:py-16">
      {/* Header */}
      <div className="text-center mb-16">
        <div className="inline-flex items-center justify-center p-3 bg-[#FF2E7E]/10 rounded-2xl mb-6 border border-[#FF2E7E]/30">
          <ShieldCheck className="w-10 h-10 text-[#FF2E7E]" />
        </div>
        <h1 className="text-3xl sm:text-5xl font-black text-white mb-6">
          {content.h1}
        </h1>
        <p className="text-slate-400 text-lg max-w-2xl mx-auto leading-relaxed">
          {content.intro[0]}
        </p>
      </div>

      <div className="space-y-12">
        {/* Section 1 */}
        <section className="bg-[#171717] border border-slate-800 rounded-3xl p-6 sm:p-10">
          <div className="flex items-start gap-4 mb-6">
            <div className="w-12 h-12 bg-cyan-500/10 text-cyan-400 rounded-xl flex items-center justify-center shrink-0">
              <ScrollText className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-2xl font-black text-white mb-2">{publicationSection.heading}</h2>
              <p className="text-slate-400">{publicationSection.paragraphs?.[0]}</p>
            </div>
          </div>

          <ul className="space-y-4 ml-16 text-slate-300 text-sm">
            {(publicationSection.bullets ?? []).map(bullet => (
              <li key={bullet} className="flex items-start gap-3">
                <CheckCircle className="w-5 h-5 text-[#FF2E7E] shrink-0" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Section 2 */}
        <section className="bg-[#171717] border border-slate-800 rounded-3xl p-6 sm:p-10">
          <div className="flex items-start gap-4 mb-6">
            <div className="w-12 h-12 bg-[#FF2E7E]/10 text-[#FF2E7E] rounded-xl flex items-center justify-center shrink-0">
              <Search className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-2xl font-black text-white mb-2">{individualSection.heading}</h2>
              <p className="text-slate-400">{individualSection.paragraphs?.[0]}</p>
            </div>
          </div>

          <ul className="space-y-4 ml-16 text-slate-300 text-sm">
            {(individualSection.bullets ?? []).map(bullet => (
              <li key={bullet} className="flex items-start gap-3">
                <CheckCircle className="w-5 h-5 text-[#FF2E7E] shrink-0" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Section 3 */}
        <section className="bg-[#171717] border border-slate-800 rounded-3xl p-6 sm:p-10">
          <div className="flex items-start gap-4 mb-6">
            <div className="w-12 h-12 bg-emerald-500/10 text-emerald-400 rounded-xl flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-2xl font-black text-white mb-2">{ethicsSection.heading}</h2>
              <p className="text-slate-400">{ethicsSection.paragraphs?.[0]}</p>
            </div>
          </div>

          <div className="ml-16 space-y-4 text-slate-300 text-sm leading-relaxed">
            <p>{ethicsSection.paragraphs?.[1]}</p>
            <ul className="list-disc pl-5 space-y-2 text-slate-400">
              {(ethicsSection.bullets ?? []).map(bullet => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      {submissionLink && (
        <div className="mt-16 text-center">
          <SmartLink
            to={submissionLink.href}
            className="inline-flex items-center gap-2 bg-[#FF2E7E] hover:bg-[#e6bb00] text-slate-950 font-black px-8 py-4 rounded-xl shadow-lg transition-transform hover:scale-105"
          >
            {submissionLink.label}
          </SmartLink>
        </div>
      )}
    </div>
  );
};
