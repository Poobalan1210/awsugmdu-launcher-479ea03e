/** Plain text with its web addresses made into links, which wrap on phones. */
export function LinkedText({ text, className = '' }: { text: string; className?: string }) {
  const parts = (text || '').split(/(https?:\/\/[^\s<>"']+)/g);
  return (
    <p className={`[overflow-wrap:anywhere] ${className}`}>
      {parts.map((part, index) => {
        if (index % 2 === 0) return part;
        // A full stop or bracket after an address belongs to the sentence.
        const url = part.replace(/[.,;:!?)\]]+$/, '');
        return (
          <span key={index}>
            <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{url}</a>
            {part.slice(url.length)}
          </span>
        );
      })}
    </p>
  );
}
