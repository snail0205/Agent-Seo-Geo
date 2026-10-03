import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// 注意:ProjectProvider 不在这里 —— 它必须挂在 AuthProvider 之内,
// 否则会在还没有会话时就请求 /api/projects(401 被静默吞掉,项目列表永远是空的)。
// 理由写在 App.tsx 的 ProjectScope 注释里。
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
