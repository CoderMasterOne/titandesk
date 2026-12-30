import { useEffect } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Section } from "../types";

const KEY_ALIAS: Record<string, string> = {
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Up: "ArrowUp",
  Down: "ArrowDown",
  Left: "ArrowLeft",
  Right: "ArrowRight",
};

type KeyboardNavigationOptions = {
  activeSectionRef: RefObject<Section>;
  setActiveSection: Dispatch<SetStateAction<Section>>;
  setNavDir: Dispatch<SetStateAction<"up" | "down" | null>>;
  setShowSettingsButton: Dispatch<SetStateAction<boolean>>;
  triggerPress: (path: string) => void;
};

/**
 * Global keyboard / remote / gamepad / mouse-hover navigation for the card grid.
 * Moves focus between cards and sections, navigates overlays and reveals the
 * settings button when the pointer approaches the top-right corner.
 */
export const useKeyboardNavigation = ({
  activeSectionRef,
  setActiveSection,
  setNavDir,
  setShowSettingsButton,
  triggerPress,
}: KeyboardNavigationOptions) => {
  useEffect(() => {
    const FOCUSABLE = 'button, [role="button"], [tabindex], input';
    let mouseX = window.innerWidth / 2;
    let mouseY = window.innerHeight / 2;
    let hoverFrame = 0;
    let lastHoverCard: HTMLElement | null = null;
    let settingsButtonVisible = false;
    const handleMouseMove = (event: MouseEvent) => {
      mouseX = event.clientX;
      mouseY = event.clientY;
      if (hoverFrame) return;
      hoverFrame = window.requestAnimationFrame(() => {
        hoverFrame = 0;
        const x = mouseX;
        const y = mouseY;
        if (document.documentElement.classList.contains("kb-nav")) {
          document.documentElement.classList.remove("kb-nav");
          lastHoverCard = null;
        }
        const nearSettings = x > window.innerWidth - 130 && y < 90;
        if (nearSettings !== settingsButtonVisible) {
          settingsButtonVisible = nearSettings;
          setShowSettingsButton(nearSettings);
        }
        const active = document.activeElement as HTMLElement | null;
        if (active && ["INPUT", "TEXTAREA"].includes(active.tagName)) return;
        const card = document
          .elementFromPoint(x, y)
          ?.closest<HTMLElement>(".game-card, .media-card") ?? null;
        if (card === lastHoverCard) return;
        lastHoverCard = card;
        if (card && card !== active) card.focus();
      });
    };

    const isVisible = (el: HTMLElement) => {
      if (el.hasAttribute("disabled")) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = window.getComputedStyle(el);
      return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
    };

    const getOverlay = () => {
      const overlays = Array.from(document.querySelectorAll<HTMLElement>(".modal-overlay, .settings-overlay"));
      for (let index = overlays.length - 1; index >= 0; index -= 1) {
        if (isVisible(overlays[index])) return overlays[index];
      }
      return null;
    };

    const getActiveRow = (active: HTMLElement | null) =>
      active?.closest<HTMLElement>(".game-cards, .media-scroller") ??
      document.querySelector<HTMLElement>(".section-row.is-active .game-cards, .section-row.is-active .media-scroller");

    const getRowCards = (row: HTMLElement) =>
      Array.from(row.querySelectorAll<HTMLElement>(".game-card, .media-card")).filter(isVisible);

    const getActiveIndex = (cards: HTMLElement[], active: HTMLElement | null, isFloat: boolean) => {
      if (!active) return -1;
      if (isFloat) {
        const ownerCard = active.closest(".media-card-wrap")?.querySelector<HTMLElement>(".media-card");
        return ownerCard ? cards.indexOf(ownerCard) : -1;
      }
      const direct = cards.indexOf(active);
      return direct >= 0 ? direct : cards.findIndex((el) => el.contains(active));
    };

    const getFocusables = () => {
      const root: ParentNode = getOverlay() ?? document;
      return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);
    };

    const centerOf = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };

    const nearestTo = (items: HTMLElement[], x: number, y: number) => {
      let best: HTMLElement | null = null;
      let bestScore = Infinity;
      for (const el of items) {
        const c = centerOf(el);
        const score = (c.x - x) ** 2 + (c.y - y) ** 2;
        if (score < bestScore) {
          bestScore = score;
          best = el;
        }
      }
      return best;
    };

    const DIRECTIONS: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };

    let syntheticEnter = false;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (syntheticEnter) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;

      if (event.key === "Enter") {
        if (active && active !== document.body && typeof active.click === "function") {
          event.preventDefault();
          if (active.dataset.pressPath) triggerPress(active.dataset.pressPath);
          if (active.dataset.enterHandler === "true") {
            syntheticEnter = true;
            active.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            syntheticEnter = false;
          } else {
            active.click();
          }
        }
        return;
      }

      const navKey = KEY_ALIAS[event.key];
      if (!navKey) return;
      event.preventDefault();
      document.documentElement.classList.add("kb-nav");

      const dir = DIRECTIONS[navKey];
      const overlay = getOverlay();

      // ---- overlays (modals / settings) keep geometric navigation ----
      if (overlay) {
        const modalItems = getFocusables();
        if (modalItems.length === 0) return;
        if (!active || active === document.body || !modalItems.includes(active)) {
          nearestTo(modalItems, mouseX, mouseY)?.focus();
          return;
        }
        const from = centerOf(active);
        let best: HTMLElement | null = null;
        let bestScore = Infinity;
        for (const el of modalItems) {
          if (el === active || active.contains(el)) continue;
          const c = centerOf(el);
          const dx = c.x - from.x;
          const dy = c.y - from.y;
          const along = dx * dir[0] + dy * dir[1];
          if (along <= 4) continue;
          const perp = Math.abs(dx * dir[1] - dy * dir[0]);
          const score = along + perp * 2.2;
          if (score < bestScore) {
            bestScore = score;
            best = el;
          }
        }
        if (!best) best = nearestTo(modalItems.filter((el) => el !== active), from.x, from.y);
        best?.focus();
        return;
      }

      const isVertical = navKey === "ArrowUp" || navKey === "ArrowDown";
      const isFloat = !!active?.classList.contains("card-float");

      // When a card's action buttons are open (after Enter), Right steps
      // onto the Shuffle / List buttons and Left steps back to the card.
      if (!isVertical) {
        const wrap = active?.closest<HTMLElement>(".media-card-wrap");
        if (wrap?.classList.contains("keyboard-open")) {
          const floats = Array.from(wrap.querySelectorAll<HTMLElement>(".card-float")).filter(isVisible);
          if (isFloat) {
            const floatIndex = floats.indexOf(active!);
            const nextFloat = navKey === "ArrowRight" ? floats[floatIndex + 1] : floats[floatIndex - 1];
            if (nextFloat) {
              nextFloat.focus();
              return;
            }
            if (navKey === "ArrowLeft") {
              wrap.querySelector<HTMLElement>(".media-card")?.focus();
              return;
            }
          } else if (navKey === "ArrowRight" && floats.length > 0) {
            const card = wrap.querySelector<HTMLElement>(".media-card");
            if (card && (active === card || card.contains(active))) {
              floats[0].focus();
              return;
            }
          }
        }
      }


      // Up / Down move one visual row inside the current section first
      // (e.g. card 1 -> card 6); only at the top/bottom row do they
      // switch to the previous/next section.
      if (isVertical) {
        // While on an open card's action buttons, Up / Down toggle between them.
        if (isFloat) {
          const openWrap = active!.closest<HTMLElement>(".media-card-wrap.keyboard-open");
          if (openWrap) {
            const openFloats = Array.from(openWrap.querySelectorAll<HTMLElement>(".card-float")).filter(isVisible);
            const openIndex = openFloats.indexOf(active!);
            const nextFloat = navKey === "ArrowDown" ? openFloats[openIndex + 1] : openFloats[openIndex - 1];
            if (nextFloat) {
              nextFloat.focus();
              return;
            }
          }
        }
        const row = getActiveRow(active);
        if (row) {
          const cards = getRowCards(row);
          const index = getActiveIndex(cards, active, isFloat);
          // No card focused yet (first load / focus on chrome): start at the
          // first card of the current section instead of jumping to the next row.
          if (index < 0) {
            cards[0]?.focus();
            cards[0]?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
            return;
          }
          if (index >= 0) {
            const centerY = (el: HTMLElement) => {
              const rect = el.getBoundingClientRect();
              return rect.top + rect.height / 2;
            };
            const ys = cards.map(centerY);
            const sorted = [...ys].sort((a, b) => a - b);
            const rowCenters: number[] = [];
            for (const y of sorted) {
              const last = rowCenters[rowCenters.length - 1];
              if (last === undefined || y - last > 80) rowCenters.push(y);
            }
            const rowOf = (y: number) => {
              let best = 0;
              let bestDistance = Infinity;
              rowCenters.forEach((center, i) => {
                const distance = Math.abs(y - center);
                if (distance < bestDistance) {
                  bestDistance = distance;
                  best = i;
                }
              });
              return best;
            };
            const currentRow = rowOf(ys[index]);
            const nextRow = currentRow + (navKey === "ArrowDown" ? 1 : -1);
            if (nextRow >= 0 && nextRow < rowCenters.length) {
              const currentLeft = cards[index].getBoundingClientRect().left;
              const candidates = cards.filter((_, i) => rowOf(ys[i]) === nextRow);
              let targetCard = candidates[0];
              let bestDistance = Infinity;
              for (const el of candidates) {
                const distance = Math.abs(el.getBoundingClientRect().left - currentLeft);
                if (distance < bestDistance) {
                  bestDistance = distance;
                  targetCard = el;
                }
              }
              targetCard?.focus();
              targetCard?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
              return;
            }
          }
        }
        const order: Section[] = ["game", "video", "music"];
        const current = order.indexOf(activeSectionRef.current);
        const delta = navKey === "ArrowDown" ? 1 : -1;
        const next = Math.min(order.length - 1, Math.max(0, current + delta));
        if (next === current) return;
        const target = order[next];
        setNavDir(delta > 0 ? "down" : "up");
        setActiveSection(target);
        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(`[data-section="${target}"] .game-card, [data-section="${target}"] .media-card`)
            ?.focus();
        });
        return;
      }

      // Left / Right move exactly one card at a time within the active row,
      // using DOM order so focus never leaps to the far end of the list.
      const row = getActiveRow(active);
      if (!row) return;
      const cards = getRowCards(row);
      if (cards.length === 0) return;

      const index = getActiveIndex(cards, active, isFloat);
      // Nothing focused yet: select the first card instead of jumping around.
      if (index < 0) {
        cards[0].focus();
        return;
      }

      const targetCard = navKey === "ArrowRight" ? cards[index + 1] : cards[index - 1];
      if (targetCard) {
        targetCard.focus();
        targetCard.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("keydown", handleKeyDown);
      if (hoverFrame) window.cancelAnimationFrame(hoverFrame);
    };
  }, [triggerPress]);
};