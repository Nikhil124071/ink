import { Link, Route, Routes } from 'react-router-dom';
import { paths } from './routes';
import ArtistToday from './screens/ArtistToday';
import ClientChat from './screens/ClientChat';
import StudioManager from './screens/StudioManager';
import Leadership from './screens/Leadership';
import DesignRequest from './screens/DesignRequest';
import ClientIntel from './screens/ClientIntel';
import Aftercare from './screens/Aftercare';
import LiveChat from './screens/LiveChat';
import RecoverBackend from './screens/RecoverBackend';
import DesignDetail from './screens/DesignDetail';
import ClientApproval from './screens/ClientApproval';
import AdminHealth from './screens/AdminHealth';
import DesignOps from './screens/DesignOps';
import ArtistProfile from './screens/ArtistProfile';
import CesLobby from './screens/CesLobby';
import Search from './screens/Search';
import Notifications from './screens/Notifications';

const screens = [
  { to: paths.artist, title: 'Artist — My work today', role: 'Artist' },
  { to: paths.chat, title: 'Client chat space', role: 'Client · Google Chat' },
  { to: paths.studio, title: 'Live studio', role: 'Studio Manager' },
  { to: paths.leadership, title: 'Command centre (ADI + ARI)', role: 'Leadership' },
  { to: paths.ces, title: 'New design request', role: 'CES' },
  { to: paths.lobby, title: 'Lobby & consultation capacity', role: 'CES' },
  { to: paths.ops, title: 'Design Ops command centre', role: 'Design Ops' },
  { to: paths.clients, title: 'Client happiness & risk', role: 'Cluster Manager' },
  { to: paths.aftercare, title: 'Aftercare & healing', role: 'Studio Manager' },
  { to: paths.health, title: 'System health', role: 'Administrator' },
  { to: paths.recover, title: 'Recover the old ADI code', role: 'Owner' },
];

function ScreenIndex() {
  return (
    <div className="desk">
      <div className="desk__inner" style={{ maxWidth: 880 }}>
        <div>
          <div className="brand" style={{ fontSize: 26 }}>ALIENS.</div>
          <h1 style={{ fontSize: 36, fontWeight: 700, letterSpacing: -0.8, marginTop: 24 }}>Aliens Intelligence — ADI &amp; ARI</h1>
          <div className="muted" style={{ marginTop: 8, fontSize: 17, lineHeight: 1.5 }}>
            Red = act now, orange = due soon, green = available / done. All data is sample data; Zoho, Google Chat and calendars are
            simulated.
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
          {screens.map((s) => (
            <Link key={s.to} to={s.to} className="card card--lg" style={{ display: 'block' }}>
              <div className="muted" style={{ fontSize: 14 }}>{s.role}</div>
              <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{s.title}</div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path={paths.home} element={<ScreenIndex />} />
      <Route path={paths.artist} element={<ArtistToday />} />
      <Route path={paths.chat} element={<ClientChat />} />
      <Route path="/chat/:spaceId" element={<LiveChat />} />
      <Route path={paths.studio} element={<StudioManager />} />
      <Route path={paths.leadership} element={<Leadership />} />
      <Route path={paths.ces} element={<DesignRequest />} />
      <Route path={paths.clients} element={<ClientIntel />} />
      <Route path={paths.aftercare} element={<Aftercare />} />
      <Route path={paths.recover} element={<RecoverBackend />} />
      <Route path="/designs/:id" element={<DesignDetail />} />
      <Route path={paths.client} element={<ClientApproval />} />
      <Route path={paths.health} element={<AdminHealth />} />
      <Route path={paths.ops} element={<DesignOps />} />
      <Route path={paths.lobby} element={<CesLobby />} />
      <Route path={paths.search} element={<Search />} />
      <Route path={paths.notifications} element={<Notifications />} />
      <Route path="/artists/:id" element={<ArtistProfile />} />
      <Route path="*" element={<ScreenIndex />} />
    </Routes>
  );
}
