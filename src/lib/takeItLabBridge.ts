useEffect(() => {
  if (activeStoreProfile !== 'take-it-lab') {
    setTilOrders([]);
    setTilSyncStatus('idle');
    return;
  }

  const tilConfig = {
    apiKey: import.meta.env.VITE_TIL_API_KEY || '',
    authDomain: import.meta.env.VITE_TIL_AUTH_DOMAIN || '',
    projectId: import.meta.env.VITE_TIL_PROJECT_ID || '',
    appId: import.meta.env.VITE_TIL_APP_ID || '',
  };

  if (!tilConfig.apiKey || !tilConfig.projectId) {
    setTilSyncStatus('error');
    setTilError('Config Firebase TAKE IT LAB belum lengkap.');
    return;
  }

  setTilSyncStatus('listening');
  setTilError(null);

  const unsubscribe = subscribeTakeItLabOrders(
    tilConfig,
    (incomingOrders) => {
      setTilOrders(incomingOrders);
      setTilSyncStatus('listening');
    },
    (err) => {
      setTilSyncStatus('error');
      setTilError(err.message);
    },
  );

  return () => {
    unsubscribe();
  };
}, [activeStoreProfile]);
