import { ChalkInstance } from "chalk";

export type CallableWithSingleStringArg = {
  [K in keyof ChalkInstance]: ChalkInstance[K] extends (
    text: string,
    ...rest: string[]
  ) => any
    ? K
    : never;
}[keyof ChalkInstance];
