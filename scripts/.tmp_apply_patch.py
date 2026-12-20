import pathlib

root = pathlib.Path(__file__).resolve().parent.parent
shell_path = root / 'miniapp/src/Shell.tsx'
css_path = root / 'miniapp/src/styles.css'

shell = shell_path.read_text(encoding='utf-8')
assert 'bottom-nav__fab' not in shell, 'patch already applied'

start = shell.index('function BottomNav(')
end = shell.index('function ConfirmDialog(')
new_nav = '''function BottomNav({
  tab,
  onChange,
  pendingCount,
  isAdmin,
  onAdd,
}: {
  tab: Tab;
  onChange: (tab: Tab) => void;
  pendingCount: number;
  isAdmin: boolean;
  onAdd: () => void;
}) {
  const items: Array<{ id: Tab; label: string; icon: IconName }> = [
    { id: 'home', label: 'Каталог', icon: 'home' },
    { id: 'search', label: 'Поиск', icon: 'search' },
    { id: 'purchases', label: 'Покупки', icon: 'bag' },
    { id: 'profile', label: 'Профиль', icon: 'user' },
  ];
  const renderItem = (item: { id: Tab; label: string; icon: IconName }) => {
    const active = tab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        className={`bottom-nav__item ${active ? 'is-active' : ''}`}
        aria-current={active ? 'page' : undefined}
        onClick={() => {
          if (!active) haptic('select');
          onChange(item.id);
        }}
      >
        <span className="bottom-nav__icon">
          <Icon name={item.icon} size={22} strokeWidth={active ? 2 : 1.75} />
          {item.id === 'purchases' && pendingCount > 0 ? <span className="bottom-nav__badge">{pendingCount > 9 ? '9+' : pendingCount}</span> : null}
        </span>
        <span>{item.label}</span>
      </button>
    );
  };
  return (
    <nav className={`bottom-nav ${isAdmin ? 'bottom-nav--admin' : ''}`} aria-label="Основная навигация">
      {items.slice(0, 2).map(renderItem)}
      {isAdmin ? (
        <button
          type="button"
          className="bottom-nav__fab"
          aria-label="Выставить аккаунт"
          onClick={() => {
            haptic('medium');
            onAdd();
          }}
        >
          <Icon name="plus" size={26} strokeWidth={2} />
        </button>
      ) : null}
      {items.slice(2).map(renderItem)}
    </nav>
  );
}

'''
shell = shell[:start] + new_nav + shell[end:]

old_call = "          {!current ? <BottomNav tab={tab} onChange={setTab} pendingCount={me.stats.pendingOrders} /> : null}"
new_call = """          {!current ? (
            <BottomNav tab={tab} onChange={setTab} pendingCount={me.stats.pendingOrders} isAdmin={isAdmin} onAdd={() => push({ name: 'product-form' })} />
          ) : null}"""
assert old_call in shell, 'call site not found'
shell = shell.replace(old_call, new_call, 1)
shell_path.write_text(shell, encoding='utf-8')

css = css_path.read_text(encoding='utf-8')
assert '.bottom-nav__fab' not in css, 'css already patched'
anchor = '.bottom-nav__item {\n  display: flex;'
fab_css = '''.bottom-nav--admin {
  grid-template-columns: repeat(5, 1fr);
}

.bottom-nav__fab {
  display: grid;
  place-items: center;
  align-self: center;
  justify-self: center;
  width: 54px;
  height: 54px;
  border: none;
  border-radius: 50%;
  background: var(--accent);
  color: #10130a;
  box-shadow: 0 8px 20px rgba(168, 224, 99, 0.35);
  cursor: pointer;
  transition:
    transform 0.16s ease,
    box-shadow 0.16s ease;
}

.bottom-nav__fab:active {
  transform: scale(0.94);
}

'''
assert anchor in css, 'css anchor not found'
css = css.replace(anchor, fab_css + anchor, 1)
css_path.write_text(css, encoding='utf-8')
print('patch applied')
