import { BaseService, type Repository, type Named } from "./base";
import * as lib from "../lib";
import square from "../lib/math";

export type User = Named & { id: string };

export enum Role {
  Admin,
  Guest,
}

/**
 * Loads users.
 * Uses the repository.
 */
export class UserService extends BaseService implements Repository<User> {
  find(id: string): User | undefined {
    this.log(`find ${id}`);
    return undefined;
  }

  total(prices: number[]): string {
    const sum = prices.reduce((acc, p) => lib.add(acc, p), 0);
    return lib.formatPrice(square(sum));
  }

  handle = () => {
    this.find("1");
  };
}
