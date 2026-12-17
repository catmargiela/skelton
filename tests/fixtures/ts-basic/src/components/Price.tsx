import { memo } from "react";
import { formatPrice } from "../lib";

type Props = { value: number };

export const Price = memo(({ value }: Props) => {
  return <span className="price">{formatPrice(value)}</span>;
});
