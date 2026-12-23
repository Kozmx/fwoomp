// Runs last, once every module has registered itself.
Promise.all([library(), loadSettings()]).then(async () => {
  await sync()
  setInterval(sync, 1100)
  maybeStartTour()
})
