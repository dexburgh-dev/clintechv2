import type { Metadata, Viewport } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { PwaInstallBanner } from '@/components/PwaInstallBanner';
import './globals.css';

const fontVariables: CSSProperties = {
  '--font-inter':
    "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  '--font-montserrat':
    "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  '--font-jetbrains-mono':
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
} as CSSProperties;

export const metadata: Metadata = {
  title: 'ClinTechBills · MediBurgh Discipline 075 Portal',
  description:
    'Precision Billing. Protected Revenue. Clinical Technology (Discipline 075) mobile case capture and billing office reconciliation.',
  applicationName: 'ClinTechBills',
  icons: {
    icon: '/images/mediburgh-icon.png',
    shortcut: '/images/mediburgh-icon.png',
    apple: '/images/mediburgh-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ClinTechBills',
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: '#090B0E',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en" className="dark" style={fontVariables}>
      <body className="bg-[#090B0E] text-[#F3F6FA] font-[family-name:var(--font-inter)] antialiased selection:bg-[#00D2C6]/30 selection:text-white">
        {children}
        <PwaInstallBanner />
      </body>
    </html>
  );
}
