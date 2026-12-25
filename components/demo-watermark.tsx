"use client";

import { useEffect, useRef } from "react";
import { demoWatermarkText, isDemoMode } from "@/lib/demo-mode";

const HOST_STYLE =
  "position:absolute!important;inset:0!important;width:100%!important;height:100%!important;" +
  "pointer-events:none!important;user-select:none!important;z-index:999!important;" +
  "display:block!important;visibility:visible!important;opacity:1!important;" +
  "overflow:hidden!important;transform:none!important;clip:auto!important;clip-path:none!important;";

function drawWatermarkCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(Math.round(width), 300);
  const h = Math.max(Math.round(height), 400);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;";

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const label = demoWatermarkText();

  // Tiled diagonal coaching-center style watermark across the entire A4 sheet
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((-34 * Math.PI) / 180);

  const stepX = 340;
  const stepY = 175;
  const span = Math.max(w, h) * 1.4;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (let y = -span; y <= span; y += stepY) {
    const rowOffset = Math.round(y / stepY) % 2 === 0 ? 0 : stepX / 2;
    for (let x = -span; x <= span; x += stepX) {
      ctx.font = "800 44px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "rgba(185, 28, 28, 0.095)";
      ctx.fillText("DEMO", x + rowOffset, y - 14);

      ctx.font = "700 12px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = "rgba(153, 27, 27, 0.135)";
      ctx.fillText(label, x + rowOffset, y + 18);
    }
  }
  ctx.restore();

  // Prominent center diagonal stamp so screenshots/prints are unmistakable
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((-34 * Math.PI) / 180);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 78px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = "rgba(185, 28, 28, 0.11)";
  ctx.fillText("DEMO COPY", 0, -16);
  ctx.font = "700 17px system-ui, -apple-system, sans-serif";
  ctx.fillStyle = "rgba(153, 27, 27, 0.18)";
  ctx.fillText("TESTING SANDBOX · NOT A LEGAL TAX INVOICE", 0, 32);
  ctx.restore();
}

/**
 * Mounts a closed-Shadow-DOM canvas watermark onto its parent sheet element
 * and restores it automatically if removed or hidden in DevTools.
 * Downloaded PDFs also have the watermark burned server-side in lib/document-pdf.ts.
 */
export function DemoDocumentWatermark() {
  const anchorRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!isDemoMode()) return;
    const container = anchorRef.current?.parentElement;
    if (!container) return;

    let host: HTMLDivElement | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let disposed = false;

    const mountHost = () => {
      if (disposed) return;
      if (host && host.parentElement === container) {
        host.remove();
      }
      const nextHost = document.createElement("div");
      nextHost.setAttribute("aria-hidden", "true");
      nextHost.style.cssText = HOST_STYLE;
      const shadow = nextHost.attachShadow({ mode: "closed" });
      const nextCanvas = document.createElement("canvas");
      shadow.appendChild(nextCanvas);
      container.appendChild(nextHost);
      host = nextHost;
      canvas = nextCanvas;
      const rect = container.getBoundingClientRect();
      drawWatermarkCanvas(nextCanvas, rect.width, rect.height);
    };

    const ensureIntact = () => {
      if (disposed) return;
      if (!host || !container.contains(host)) {
        mountHost();
        return;
      }
      const cs = window.getComputedStyle(host);
      const rect = container.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      const tampered =
        cs.display === "none" ||
        cs.visibility === "hidden" ||
        Number(cs.opacity) < 0.9 ||
        cs.pointerEvents !== "none" ||
        hostRect.width < rect.width * 0.8 ||
        hostRect.height < rect.height * 0.8;
      if (tampered) {
        mountHost();
      } else if (canvas) {
        drawWatermarkCanvas(canvas, rect.width, rect.height);
      }
    };

    mountHost();

    const mutationObserver = new MutationObserver(() => {
      ensureIntact();
    });
    mutationObserver.observe(container, {
      childList: true,
      subtree: false,
      attributes: true,
      attributeFilter: ["style", "class", "hidden"],
    });

    const resizeObserver = new ResizeObserver(() => {
      if (canvas && container) {
        const rect = container.getBoundingClientRect();
        drawWatermarkCanvas(canvas, rect.width, rect.height);
      }
    });
    resizeObserver.observe(container);

    const guardTimer = window.setInterval(ensureIntact, 1000);

    return () => {
      disposed = true;
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      window.clearInterval(guardTimer);
      host?.remove();
    };
  }, []);

  if (!isDemoMode()) return null;
  return <span ref={anchorRef} hidden aria-hidden="true" />;
}
