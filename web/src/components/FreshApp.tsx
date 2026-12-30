import { Component, useEffect, useState } from 'react'
import { recover, reloadFresh, watchVersion } from '../utils/freshApp'
import { applyAppUpdate, isInstalledApp, watchAppUpdate } from '../utils/appUpdate'
import '../styles/fresh-app.css'

/** จอสำรองตอนแอปเปิดไม่ขึ้น ดีกว่าจอขาวที่ไม่บอกอะไรเลย */
export function LoadFailed(): React.JSX.Element {
  return (
    <div className="fresh-fail" role="alert">
      <h1>เปิดแอปไม่สำเร็จ</h1>
      <p>เช็คอินเทอร์เน็ตแล้วกดโหลดใหม่ ถ้ายังไม่ขึ้นให้แจ้งออฟฟิศ</p>
      <button type="button" className="fresh-btn" onClick={() => void reloadFresh()}>โหลดใหม่</button>
    </div>
  )
}

export class FreshBoundary extends Component<{ children: React.ReactNode }, { state: 'ok' | 'reloading' | 'failed' }> {
  state = { state: 'ok' as 'ok' | 'reloading' | 'failed' }

  static getDerivedStateFromError(): { state: 'failed' } {
    return { state: 'failed' }
  }

  componentDidCatch(e: unknown): void {
    if (recover(e)) this.setState({ state: 'reloading' })
  }

  render(): React.ReactNode {
    if (this.state.state === 'reloading') return null
    return this.state.state === 'failed' ? <LoadFailed /> : this.props.children
  }
}

/** ไม่โหลดซ้ำเองตอนใช้งานอยู่ เพราะรูปหรือข้อมูลที่กรอกค้างไว้จะหาย ให้คนกดเอง */
export function UpdateBar(): React.JSX.Element | null {
  const [fresh, setFresh] = useState(false)
  useEffect(() => {
    if (isInstalledApp()) return watchAppUpdate(setFresh)
    return import.meta.env.PROD ? watchVersion(() => setFresh(true)) : undefined
  }, [])
  if (!fresh) return null
  return (
    <div className="fresh-bar" role="status">
      <span>มีแอปรุ่นใหม่</span>
      <button type="button" className="fresh-btn" onClick={() => void (isInstalledApp() ? applyAppUpdate() : reloadFresh())}>อัปเดต</button>
    </div>
  )
}
