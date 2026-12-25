/**
 * Shared copy for the Critic Criteria and Critic Submission pages.
 *
 * The same module feeds both the React pages and the crawler-only HTML
 * rendered by the edge middleware, so the visible page and the bot response
 * cannot drift apart. Keep this file free of React/DOM imports.
 */

import type { StaticPageContent } from './aboutPages.js';

export const CRITIC_SUBMISSION_FORM_LABELS = {
  fullName: 'Nama Lengkap',
  publicationName: 'Nama Publikasi / Media',
  publicationUrl: 'URL Publikasi / Media',
  portfolioUrl: 'Link Portofolio (Contoh Ulasan)',
  twitterHandle: 'Akun Twitter / X',
  motivation: 'Mengapa kamu layak menjadi Kritikus Sotoy?',
} as const;

export const CRITIC_SUBMISSION_SUBMIT_LABEL = 'Kirim Pengajuan';

export const CRITIC_SUBMISSION_AGREEMENT =
  'Dengan mengirimkan formulir ini, Anda menyetujui syarat & ketentuan pengajuan kritikus Sotoy Film.';

export const CRITIC_CRITERIA_CONTENT: StaticPageContent = {
  h1: 'Kriteria & Panduan Penilaian Kurator Kritikus',
  intro: [
    'Ini adalah panduan komprehensif kami untuk menilai kualifikasi Kritikus Sotoy (Kritikus Terverifikasi). Kami berkomitmen untuk menyajikan opini yang beragam, profesional, dan dapat diandalkan oleh para cinephile.',
  ],
  sections: [
    {
      id: 'kualifikasi-publikasi',
      heading: '1. Kualifikasi Publikasi',
      paragraphs: [
        'Publikasi (media cetak, digital, atau platform independen) tempat Anda bernaung harus memenuhi standar berikut:',
      ],
      bullets: [
        'Konsistensi Penerbitan: Media telah menerbitkan ulasan film/serial secara rutin minimal selama 12 bulan terakhir.',
        'Jangkauan & Audiens: Memiliki audiens organik yang jelas dan dapat diverifikasi (misal: traffic website, pelanggan, atau pengikut media sosial).',
        'Kualitas Editorial: Konten disunting dengan baik, profesional, tidak mengandung ujaran kebencian, plagiarisme, atau spam.',
      ],
    },
    {
      id: 'kualifikasi-kritikus-individu',
      heading: '2. Kualifikasi Kritikus Individu',
      paragraphs: [
        'Bagi Anda yang beroperasi sebagai kritikus mandiri, kreator konten video, atau podcaster:',
      ],
      bullets: [
        'Kreator Video (YouTube/TikTok): Menghasilkan konten ulasan film yang berdedikasi tinggi, bukan sekadar ringkasan alur cerita (spoiler recap). Memiliki subscriber/pengikut minimal 30.000 organik.',
        'Podcaster: Podcast harus berfokus pada film/TV, telah merilis minimal 30 episode orisinal yang stabil di berbagai platform, dan memiliki pendengar reguler.',
        'Kritikus Freelance: Telah menerbitkan setidaknya 20 ulasan film/serial berkualitas di media atau platform terkemuka dalam kurun waktu 2 tahun terakhir.',
      ],
    },
    {
      id: 'pedoman-etika-pencabutan',
      heading: '3. Pedoman Etika & Pencabutan',
      paragraphs: [
        'Status Kritikus Sotoy adalah hak istimewa yang dipertahankan melalui integritas.',
        'Sotoy Film berhak mencabut status kritikus terverifikasi tanpa pemberitahuan sebelumnya jika ditemukan pelanggaran seperti:',
      ],
      bullets: [
        'Plagiarisme ulasan atau mengambil opini dari pembuat konten lain.',
        'Menerima bayaran dari studio untuk memberikan skor yang tidak obyektif (bribery).',
        'Ujaran kebencian, diskriminasi rasial, atau pelecehan yang menargetkan individu maupun komunitas.',
        'Ketidakaktifan publikasi ulasan selama lebih dari 12 bulan berturut-turut.',
      ],
      links: [
        {
          label: 'Siap Bergabung? Kembali ke Form Pengajuan',
          href: '/gabung-kritikus',
        },
      ],
    },
  ],
};

export const CRITIC_SUBMISSION_CONTENT: StaticPageContent = {
  h1: 'Program Kurator Kritikus Film Terverifikasi',
  intro: [
    'Apakah kamu memiliki pandangan kritis yang tajam tentang sinema? Daftar menjadi Kritikus Sotoy (Kritikus Terverifikasi) dan jadikan suaramu bagian dari agregasi skor kurator film tahunan kami.',
  ],
  sections: [
    {
      id: 'tentang-kritikus-sotoy',
      heading: 'Tentang Kritikus Sotoy',
      paragraphs: [
        'Kami mencari suara-suara unik dan berdedikasi dalam kritik film. Sebagai kritikus terverifikasi, ulasan Anda akan berkontribusi langsung pada agregat Skor Sotoy Kritikus di database kami.',
        'Seleksi pendaftaran ini diadakan secara ketat satu tahun sekali dan diseleksi langsung secara manual oleh kurator internal Sotoy Film untuk memastikan kualitas ulasan.',
      ],
      links: [{ label: 'Baca Criteria Code Kami', href: '/kriteria-kritikus' }],
    },
    {
      id: 'formulir-pendaftaran',
      heading: 'Formulir Pendaftaran',
      bullets: [
        ...Object.values(CRITIC_SUBMISSION_FORM_LABELS),
        CRITIC_SUBMISSION_SUBMIT_LABEL,
      ],
    },
  ],
  footerNote: CRITIC_SUBMISSION_AGREEMENT,
};
