export const paths = {
  home: '/',
  artist: '/artist',
  chat: '/chat',
  liveChat: (space: string) => `/chat/${space.replace('spaces/', '')}`,
  studio: '/studio',
  leadership: '/leadership',
  ces: '/ces',
  clients: '/clients',
  aftercare: '/aftercare',
  recover: '/admin/recover-backend',
} as const;
