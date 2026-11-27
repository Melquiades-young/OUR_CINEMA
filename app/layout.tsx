import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "OUR CINEMA — A Private Film Club",
  description: "A little place for films, friends and memories."
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}