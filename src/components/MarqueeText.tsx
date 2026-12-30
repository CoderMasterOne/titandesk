import { memo, useEffect, useRef, useState } from "react";

const MarqueeTextInner = ({ text, className = "" }: { text: string; className?: string }) => {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => setOverflow(host.scrollWidth > host.clientWidth + 1);
    measure();
    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(host);
    // Pause the scrolling animation while the card is off-screen or hidden,
    // so only titles that are actually visible keep animating.
    const intersectionObserver = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry) setVisible(entry.isIntersecting);
    });
    intersectionObserver.observe(host);
    return () => {
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
    };
  }, [text]);

  return (
    <span ref={hostRef} className={`marquee-host ${className}`}>
      {overflow ? (
        <span
          className="marquee-track"
          style={{
            animationDuration: `${Math.max(72, text.length * 3.6)}s`,
            animationPlayState: visible ? "running" : "paused",
          }}
        >
          <span className="marquee-item">{text}</span>
          <span className="marquee-item" aria-hidden="true">{text}</span>
        </span>
      ) : (
        text
      )}
    </span>
  );
};

export const MarqueeText = memo(MarqueeTextInner);