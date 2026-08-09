import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
  import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
  } from "@/components/ui/card"

  export default function KeywordResearch() {
    const [seedKeyword, setSeedKeyword] = useState("")

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">关键词研究</h1>
          <p className="text-muted-foreground mt-1">
            输入种子关键词,AI 自动扩展长尾词、分析搜索意图与竞争度
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>种子词扩展</CardTitle>
            <CardDescription>
              输入产品核心词,AI 将生成相关长尾词、疑问词和比较词
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-3">
              <Input
                placeholder="输入种子关键词,如：best running shoes"
                value={seedKeyword}
                onChange={(e) => setSeedKeyword(e.target.value)}
                className="max-w-md"
              />
              <Button>开始分析</Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>关键词列表</CardTitle>
            <CardDescription>分析结果将展示在这里</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              暂无数据,请先输入种子词进行分析
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }