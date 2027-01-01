const NAME = /^bluebox-places-\d{4}-\d{2}-\d{2}$/;

function isOpen(wrangler, name) {
  try {
    const [{ results }] = JSON.parse(wrangler(["d1", "execute", name, "--remote", "--json", "--command", "SELECT release FROM list WHERE id = 1"]));
    return results.length === 1;
  } catch {
    return false;
  }
}

// spec/cloud/find.md, "Story: Find a business's number / The list is one month of Overture, and a broken or half loaded one never opens"
export function newestOpenList(databases, wrangler) {
  return databases
    .filter(({ name }) => NAME.test(name))
    .sort((one, other) => (one.name < other.name ? 1 : -1))
    .find(({ name }) => isOpen(wrangler, name));
}
