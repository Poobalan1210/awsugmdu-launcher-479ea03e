import { useEffect, useRef } from 'react';

/**
 * Scrolls a card to the top when it opens out of sight, as the next one in a
 * review list can. One opened with a click is already in view and stays put.
 */
export function useShowWhenOpened(open: boolean | undefined) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !card.current) return;
    const { top } = card.current.getBoundingClientRect();
    // The page header covers the first 80 pixels.
    if (top < 80 || top > window.innerHeight * 0.75) card.current.scrollIntoView({ block: 'start' });
  }, [open]);
  return card;
}
