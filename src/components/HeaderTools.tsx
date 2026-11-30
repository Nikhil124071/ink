/** Search and notification shortcuts for signed-in screens. The badge shows real unread counts only. */
import { Link } from 'react-router-dom';
import { useApi, useApiData } from '../api/ApiProvider';
import { paths } from '../routes';
import { BellIcon, SearchIcon } from './icons';

export function HeaderTools() {
  const { status } = useApi();
  const n = useApiData<{ unread: number }>(status === 'ready' ? 'notifications' : null);
  if (status !== 'ready') return null;
  const unread = n.data?.unread ?? 0;
  return (
    <div className="row" style={{ gap: 6 }}>
      <Link to={paths.search} aria-label="Search" className="icon-btn">
        <SearchIcon />
      </Link>
      <Link to={paths.notifications} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="icon-btn" style={{ position: 'relative' }}>
        <BellIcon />
        {unread > 0 && (
          <span style={{ position: 'absolute', top: 4, right: 2, minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: 'var(--red)', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Link>
    </div>
  );
}
