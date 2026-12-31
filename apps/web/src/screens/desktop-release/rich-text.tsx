import { Fragment, type ReactNode } from "react";

export function RichText({ template, parts }: { template: string; parts: Record<string, ReactNode> }) {
  const pieces = template.split(/\{(\w+)\}/);
  return (
    <>
      {pieces.map((piece, index) =>
        index % 2 === 1 ? <Fragment key={index}>{parts[piece] ?? `{${piece}}`}</Fragment> : piece,
      )}
    </>
  );
}
