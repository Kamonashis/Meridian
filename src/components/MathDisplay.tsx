import React, { useMemo } from 'react';
import katex from 'katex';

interface MathDisplayProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

/**
 * Memoized KaTeX renderer emitting both HTML and semantic MathML
 * (`output: 'htmlAndMathml'`) with theme color inheritance and zero layout shift.
 */
export const MathDisplay: React.FC<MathDisplayProps> = React.memo(({
  latex,
  displayMode = false,
  className = '',
}) => {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode,
        output: 'htmlAndMathml',
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch {
      return '';
    }
  }, [latex, displayMode]);

  if (!html) {
    return <span className={`font-mono text-xs ${className}`}>{latex}</span>;
  }

  return (
    <span
      className={`inline-block max-w-full overflow-x-auto align-middle text-inherit ${displayMode ? 'block w-full' : ''} ${className}`}
      style={{ minHeight: displayMode ? '1.8em' : '1.1em' }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

MathDisplay.displayName = 'MathDisplay';
