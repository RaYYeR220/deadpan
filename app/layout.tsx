import type { Metadata } from 'next';
import { DM_Mono, Readex_Pro } from 'next/font/google';
import './globals.css';

const text = Readex_Pro({ subsets: ['latin'], weight: ['300', '400', '500'], variable: '--text' });
const mono = DM_Mono({ subsets: ['latin'], weight: '400', variable: '--mono' });

export const metadata: Metadata = {
  metadataBase: new URL(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'localhost:3000'}`),
  title: 'Deadpan',
  description: 'A silent bug in a train-booking agent, a trace in Sentry, and a detective agent. Find the bug first.',
  openGraph: { title: 'Nothing failed. The train was wrong.', description: '24 silent bugs in one AI agent. Sentry turned red for 2 of them.', type: 'website' },
  twitter: { card: 'summary_large_image' },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${text.variable} ${mono.variable}`}><body>{children}</body></html>;
}
