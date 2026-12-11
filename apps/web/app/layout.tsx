import './globals.css';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'DocChat: ask your documents', description: 'Upload documents and get cited answers.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
