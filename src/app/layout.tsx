import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie — order food over MCP",
  description: "Twiggy's own AI food-ordering agent, powered by the Twiggy MCP server.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#0e0f12] text-neutral-100 antialiased">
        {children}
      </body>
    </html>
  );
}
