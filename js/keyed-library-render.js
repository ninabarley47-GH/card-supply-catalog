export function createKeyedElementRenderer() {
  let previous = new Map();

  return (items, { keyOf, identityOf, create, update }) => {
    const next = new Map();
    const elements = items.map((item, index) => {
      const key = keyOf(item);
      const identity = identityOf(item);
      const cached = previous.get(key);
      const reusable = cached && cached.identity.length === identity.length &&
        cached.identity.every((value, identityIndex) => Object.is(value, identity[identityIndex]));
      const element = reusable ? cached.element : create(item, index);
      if (reusable) update?.(element, item, index);
      next.set(key, { identity, element });
      return element;
    });

    previous = next;
    return elements;
  };
}
