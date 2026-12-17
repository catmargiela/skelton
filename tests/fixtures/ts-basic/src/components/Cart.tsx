import { Price } from "./Price";
import { UserService } from "../services/user-service";

const service = new UserService();

export default function Cart({ items }: { items: number[] }) {
  return (
    <div>
      <Price value={Number(service.total(items))} />
    </div>
  );
}
