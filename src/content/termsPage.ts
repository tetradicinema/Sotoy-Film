/**
 * Shared content for the Terms & Conditions page.
 *
 * The copy is taken verbatim from src/components/Pages/TermsPage.tsx and feeds
 * the crawler-only body rendered by the edge middleware. Keep every sentence
 * identical to the React page: the component remains the source of truth.
 */

import { type RichText, type TextRun } from './privacyPage.js';

export interface TermsSection {
  id: string;
  heading: string;
  paragraphs: RichText[];
  bullets?: RichText[];
}

export interface TermsPageContent {
  title: string;
  badge: string;
  lastUpdated: string;
  audience: string;
  summary: {
    heading: string;
    paragraphs: RichText[];
  };
  sections: TermsSection[];
}

const strong = (text: string): TextRun => ({ text, strong: true });
const em = (text: string): TextRun => ({ text, em: true });

export const TERMS_PAGE_CONTENT: TermsPageContent = {
  title: 'Syarat & Ketentuan (Terms & Conditions)',
  badge: 'Perjanjian Pengguna Platform',
  lastUpdated: 'Terakhir Diperbarui: September 2026',
  audience: 'Berlaku untuk seluruh Warga & Kontributor Sotoy Film',
  summary: {
    heading: 'Kode Etik Komunitas Warga Sotoy',
    paragraphs: [
      [
        'Selamat datang di Sotoy Film. Dengan mengakses website, membuat akun, memberikan ulasan Skor Sotoy, atau memposting Buzz opini, Anda menyetujui untuk terikat oleh Syarat dan Ketentuan berikut. Semangat utama kami adalah ',
        strong('kebebasan berpendapat yang bertanggung jawab dan apresiasi seni yang sehat'),
        '.',
      ],
    ],
  },
  sections: [
    {
      id: 'hak-cipta-kepemilikan-materi',
      heading: '1. Hak Cipta & Kepemilikan Materi',
      paragraphs: [],
      bullets: [
        [
          strong('Artikel Redaksi:'),
          ' Seluruh naskah liputan, wawancara sineas, esai film studies, dan infografis yang diproduksi oleh ',
          em('Penulis Sotoy'),
          ' dan ',
          em('Redaksi Sotoy Film'),
          ' dilindungi oleh undang-undang hak cipta. Dilarang menyalin atau mendistribusikan ulang untuk kepentingan komersial tanpa izin tertulis.',
        ],
        [
          strong('Konten Kiriman Pengguna (UGC):'),
          ' Anda tetap memiliki hak cipta atas ulasan dan buzz yang Anda tulis. Namun dengan memposting di Sotoy Film, Anda memberikan lisensi non-eksklusif, bebas royalti kepada kami untuk menampilkan, mengagregasi, dan mengutip pendapat Anda di platform.',
        ],
        [
          strong('Materi Promosi Film & Poster:'),
          ' Seluruh poster film, cuplikan foto adegan, dan trailer yang ditampilkan di database adalah hak milik masing-masing studio produksi, distributor, dan pemegang hak cipta resmi yang digunakan untuk tujuan kritik dan ulasan edukatif (',
          em('Fair Use'),
          ').',
        ],
      ],
    },
    {
      id: 'aturan-spoiler-tata-krama-ulasan',
      heading: '2. Aturan Spoiler & Tata Krama Ulasan',
      paragraphs: [
        [
          'Bebas berpendapat bukan berarti merusak kenikmatan menonton orang lain. Setiap kontributor wajib mematuhi panduan berikut:',
        ],
      ],
      bullets: [
        [
          strong('Peringatan Spoiler Wajib:'),
          ' Ulasan atau buzz yang membocorkan plot twist, akhir cerita, atau identitas karakter kunci wajib menyertakan penanda peringatan ',
          em('[SPOILER ALERT]'),
          ' di awal tulisan.',
        ],
        [
          strong('Larangan Ujaran Kebencian & SARA:'),
          ' Kritik diarahkan pada karya film (naskah, akting, teknis sinematografi), BUKAN berupa serangan personal, pelecehan, diskriminasi gender, ras, maupun fitnah terhadap sineas maupun sesama pengguna.',
        ],
      ],
    },
    {
      id: 'integritas-skor-sotoy',
      heading: '3. Integritas Sistem Skor Sotoy & Anti-Review Bombing',
      paragraphs: [
        ['Sotoy Film menjunjung tinggi kejujuran rating. Kami secara ketat melarang:'],
      ],
      bullets: [
        [
          'Penggunaan akun palsu ganda (*multi-accounting/bots*) untuk memanipulasi rata-rata skor film (*review bombing* ataupun *astroturfing* positif).',
        ],
        [
          'Menerima bayaran, hadiah rahasia, atau suap dari pihak manapun untuk memanipulasi Skor Sotoy tanpa transparansi tanda sponsor.',
        ],
        [
          'Pelanggaran terhadap poin ini akan berakibat pada pencabutan badge verifikasi dan penonaktifan akun secara permanen.',
        ],
      ],
    },
    {
      id: 'kewenangan-moderasi',
      heading: '4. Kewenangan Moderasi & Penegakan Sanksi',
      paragraphs: [
        [
          'Tim Moderator dan Admin Sotoy Film berhak menghapus komentar, menurunkan postingan buzz, atau menangguhkan akun pengguna yang terbukti melanggar kode etik komunitas tanpa pemberitahuan sebelumnya demi menjaga kenyamanan bersama.',
        ],
      ],
    },
    {
      id: 'hukum-yang-berlaku',
      heading: '5. Hukum yang Berlaku',
      paragraphs: [
        [
          'Syarat dan Ketentuan ini diatur dan ditafsirkan sesuai dengan hukum Negara Kesatuan Republik Indonesia, termasuk Undang-Undang Informasi dan Transaksi Elektronik (UU ITE).',
        ],
      ],
    },
  ],
};
