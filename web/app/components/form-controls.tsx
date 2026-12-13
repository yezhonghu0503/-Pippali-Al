"use client"

// 组件库版本的下拉框 / 复选框 / 文件选择，写法和原生 <select> / <input type="checkbox"> / <input type="file"> 保持一致，
// 页面里只需把标签名换掉：onChange 仍然收到 event.target.value / event.target.checked。
import * as React from "react"
import { Select as SelectPrimitive, Checkbox as CheckboxPrimitive } from "radix-ui"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, Upload } from "lucide-react"

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ")

/* ---------- 下拉框 ---------- */

type Option = { value: string; label: React.ReactNode; disabled: boolean }
type ValueEvent = { target: { value: string }; currentTarget: { value: string } }

const EMPTY = "__app_select_empty__"
const encode = (value: string) => (value === "" ? EMPTY : value)
const decode = (value: string) => (value === EMPTY ? "" : value)

function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textOf).join("")
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children)
  return ""
}

function collectOptions(children: React.ReactNode, out: Option[] = []): Option[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<{ value?: string | number; children?: React.ReactNode; disabled?: boolean }>(child)) return
    if (child.type === React.Fragment) return void collectOptions(child.props.children, out)
    if (child.type !== "option") return
    const value = child.props.value === undefined ? textOf(child.props.children) : String(child.props.value)
    out.push({ value, label: child.props.children, disabled: !!child.props.disabled })
  })
  return out
}

type AppSelectProps = {
  value?: string | number
  onChange?: (event: ValueEvent) => void
  children?: React.ReactNode
  disabled?: boolean
  required?: boolean
  name?: string
  id?: string
  className?: string
  title?: string
  "aria-label"?: string
  "aria-describedby"?: string
}

export function AppSelect({ value, onChange, children, disabled, required, name, id, className, title, ...aria }: AppSelectProps) {
  const options = collectOptions(children)
  const current = value === undefined || value === null ? "" : String(value)
  // 和原生一样：值不在选项里时显示第一项
  const shown = options.find((option) => option.value === current) ?? options[0]
  const change = (next: string) => {
    const decoded = decode(next)
    onChange?.({ target: { value: decoded }, currentTarget: { value: decoded } })
  }
  return (
    <SelectPrimitive.Root value={shown ? encode(shown.value) : undefined} onValueChange={change} disabled={disabled} required={required} name={name}>
      <SelectPrimitive.Trigger id={id} title={title} className={cx("app-select", className)} {...aria}>
        <span className="app-select-value">
          <SelectPrimitive.Value>{shown?.label}</SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDownIcon className="app-select-chevron" aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content className="app-select-content" position="popper" sideOffset={6} align="start">
          <SelectPrimitive.ScrollUpButton className="app-select-scroll"><ChevronUpIcon aria-hidden="true" /></SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="app-select-viewport">
            {options.map((option) => (
              <SelectPrimitive.Item key={option.value} value={encode(option.value)} disabled={option.disabled} className="app-select-item">
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="app-select-check"><CheckIcon aria-hidden="true" /></SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="app-select-scroll"><ChevronDownIcon aria-hidden="true" /></SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

/* ---------- 复选框 ---------- */

type CheckedEvent = { target: { checked: boolean }; currentTarget: { checked: boolean } }

type AppCheckboxProps = {
  checked?: boolean
  onChange?: (event: CheckedEvent) => void
  disabled?: boolean
  required?: boolean
  name?: string
  id?: string
  className?: string
  "aria-label"?: string
  "aria-describedby"?: string
}

export function AppCheckbox({ checked, onChange, className, ...rest }: AppCheckboxProps) {
  return (
    <CheckboxPrimitive.Root
      className={cx("app-checkbox", className)}
      checked={!!checked}
      onCheckedChange={(next) => {
        const value = next === true
        onChange?.({ target: { checked: value }, currentTarget: { checked: value } })
      }}
      {...rest}
    >
      <CheckboxPrimitive.Indicator className="app-checkbox-indicator">
        <CheckIcon aria-hidden="true" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

/* ---------- 文件选择 ---------- */

type AppFileInputProps = Omit<React.ComponentProps<"input">, "type"> & { buttonLabel?: string; emptyLabel?: string }

const fileNames = (input: HTMLInputElement | null) => {
  const files = input?.files ? Array.from(input.files) : []
  if (!files.length) return ""
  return files.length === 1 ? files[0].name : `${files[0].name} 等 ${files.length} 个文件`
}

export function AppFileInput({ ref, className, onChange, disabled, buttonLabel = "选择文件", emptyLabel = "未选择文件", "aria-label": ariaLabel, ...props }: AppFileInputProps) {
  const inner = React.useRef<HTMLInputElement | null>(null)
  const [label, setLabel] = React.useState("")
  const setRef = (node: HTMLInputElement | null) => {
    inner.current = node
    if (typeof ref === "function") ref(node)
    else if (ref) (ref as React.RefObject<HTMLInputElement | null>).current = node
  }
  // 页面用 ref 清空 value 或表单 reset 后，同步显示的文件名
  React.useLayoutEffect(() => {
    const next = fileNames(inner.current)
    if (next !== label) setLabel(next)
  })
  React.useEffect(() => {
    const form = inner.current?.form
    if (!form) return
    const reset = () => setTimeout(() => setLabel(fileNames(inner.current)))
    form.addEventListener("reset", reset)
    return () => form.removeEventListener("reset", reset)
  }, [])
  return (
    <span className={cx("app-file", className)} data-disabled={disabled || undefined}>
      <button type="button" className="app-file-button" disabled={disabled} aria-label={ariaLabel} onClick={() => inner.current?.click()}>
        <Upload aria-hidden="true" />
        {buttonLabel}
      </button>
      <input
        {...props}
        ref={setRef}
        type="file"
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="app-file-input"
        onChange={(event) => {
          setLabel(fileNames(event.currentTarget))
          onChange?.(event)
        }}
      />
      <span className="app-file-name" data-empty={!label || undefined}>{label || emptyLabel}</span>
    </span>
  )
}
