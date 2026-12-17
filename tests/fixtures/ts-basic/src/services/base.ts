export interface Repository<T> {
  find(id: string): T | undefined;
}

export interface Named {
  name: string;
}

export abstract class BaseService {
  protected log(message: string) {
    console.log(message);
  }
}
