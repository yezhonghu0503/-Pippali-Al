import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./workbench.css";
import { StudioShell } from "./components/studio-shell";

export const metadata: Metadata = {
  title: "工作室总览 · Pippali Studio",
  description: "Pippali 创作工作室：项目、素材、制作与交付",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body><StudioShell>{children}</StudioShell></body></html>;
}
