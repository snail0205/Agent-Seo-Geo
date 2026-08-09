import { BrowserRouter, Routes, Route } from "react-router-dom"
  import KeywordResearch from "@/pages/KeywordResearch"
   
  export default function App() {
    return (
      <BrowserRouter>
        <div className="flex min-h-screen">
          <aside className="w-56 border-r bg-sidebar p-4">
            <h1 className="text-lg font-bold mb-6">SeoGeo Agent</h1>
            <nav className="space-y-1">
              <a href="/" className="block px-3 py-2 rounded-md text-sm font-medium bg-accent rounded-md">
                关键词研究
              </a>
            </nav>
          </aside>
          <main className="flex-1 p-8">
            <Routes>
              <Route path="/" element={<KeywordResearch />} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
    )
  }