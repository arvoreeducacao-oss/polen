import { createContext, useContext } from "react";

export type StepPeople = (id: string) => string | null;

export const StepPeopleContext = createContext<StepPeople>(() => null);

export function useStepPeople(): StepPeople {
  return useContext(StepPeopleContext);
}
