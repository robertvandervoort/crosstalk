import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Crosstalk",
  description: "A multi-LLM chatroom where endpoints take turns responding.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-neutral-950 text-neutral-50`}
      >
        <div className="min-h-dvh">
          <header className="sticky top-0 z-50 border-b border-white/10 bg-neutral-950/70 backdrop-blur">
            <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3">
              <div className="flex items-center gap-3">
                <Link href="/" className="text-sm font-semibold tracking-wide">
                  Crosstalk
                </Link>
                <span className="hidden text-xs text-white/60 sm:inline">
                  Multi-endpoint LLM conversations
                </span>
              </div>
              <nav className="flex items-center gap-2 text-sm">
                <Link
                  href="/"
                  className="rounded-md px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white"
                >
                  Home
                </Link>
                <Link
                  href="/chats"
                  className="rounded-md px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white"
                >
                  Chats
                </Link>
                <Link
                  href="/settings"
                  className="rounded-md px-3 py-1.5 text-white/80 hover:bg-white/10 hover:text-white"
                >
                  Settings
                </Link>
              </nav>
            </div>
          </header>
          <main className="mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
        </div>
      </body>
    </html>
  );
}
