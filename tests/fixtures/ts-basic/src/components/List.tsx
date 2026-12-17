import { Price } from "./Price";

// Fragments (<>…</>) have no tag name.
export function List({ values }: { values: number[] }) {
  return (
    <>
      {values.map((v) => (
        <Price key={v} value={v} />
      ))}
    </>
  );
}
