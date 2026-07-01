import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Forecast Platform',
  description: 'A simplified Polymarket-like prediction platform',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif' }}>
        {children}
      </body>
    </html>
  );
}
