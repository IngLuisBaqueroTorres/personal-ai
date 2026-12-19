
import { useState } from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";

type CodeBlockProps = {
  language?: string;
  children: string;
};

export default function CodeBlock({
  language = "text",
  children,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error("No se pudo copiar el código:", error);
    }
  };

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>{language}</span>

        <button
          type="button"
          className="code-copy-button"
          onClick={handleCopy}
        >
          {copied ? "Copiado" : "Copiar"}
        </button>
      </div>

      <SyntaxHighlighter
        language={language.toLowerCase()}
        style={vscDarkPlus}
        showLineNumbers
        wrapLongLines
        customStyle={{
          margin: 0,
          padding: "14px",
          background: "#08141d",
          fontSize: "10px",
          lineHeight: 1.6,
        }}
      >
        {children.replace(/\n$/, "")}
      </SyntaxHighlighter>
    </div>
  );
}
