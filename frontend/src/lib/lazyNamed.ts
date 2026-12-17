import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

// `any` props: the module's own component type decides them, this helper only forwards it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>

/** `React.lazy` for a module that exports the component by name instead of as its default; keeps the component's props. */
export function lazyNamed<Name extends string, Module extends Record<Name, AnyComponent>>(
  load: () => Promise<Module>,
  name: Name,
): LazyExoticComponent<Module[Name]> {
  return lazy(async () => ({ default: (await load())[name] }))
}
