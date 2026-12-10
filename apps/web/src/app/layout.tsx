import type { Metadata } from "next";
import { Archivo_Black, IBM_Plex_Mono, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const archivoBlack = Archivo_Black({
    weight: "400",
    subsets: ["latin"],
    variable: "--font-archivo-black",
});

const ibmPlexMono = IBM_Plex_Mono({
    weight: ["400", "500", "600", "700"],
    subsets: ["latin"],
    variable: "--font-ibm-plex-mono",
});

const jetbrainsMono = JetBrains_Mono({
    weight: ["400", "700"],
    subsets: ["latin"],
    variable: "--font-jetbrains-mono",
});

export const metadata: Metadata = {
    title: "Cents",
    description: "Prepare one Canonical Listing for multiple marketplaces.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
    const fonts = `${archivoBlack.variable} ${ibmPlexMono.variable} ${jetbrainsMono.variable}`;
    return (
        <html lang="en" className={fonts}>
            <body>{children}</body>
        </html>
    );
}
