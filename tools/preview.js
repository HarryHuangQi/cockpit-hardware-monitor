const demo = new URLSearchParams(location.search).has('demo')
let fixture
window.preview = {
  demo,
  settings:demo?{layout:'12+2',rearSerial:'DEMO-01',internalSerial:'DEMO-05'}:{},
  async get(key, signal) {
    const response = await fetch('/api/' + key, { signal, headers: {'X-HWM':'preview'} })
    if (!response.ok) throw Error('本地预览服务不可用')
    const data = await response.json()
    if(data.failure) throw Error(data.failure)
    return data
  },
  async sample(group, signal) {
    if (!demo) return this.get(group, signal)
    fixture ??= this.get('demo')
    return (await fixture)[group]
  }
}
