import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type ReactNode,
} from "react";
import { CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Label } from "@/shared/ui/label";

interface FieldProps {
  label: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

type AssociableProps = { id?: string; "aria-describedby"?: string };

/**
 * Labelled form field. Generates an id and links it to the control so the label is
 * announced by screen readers and focuses its input on click.
 *
 * A `div`/`span` child holds a *group* of controls (a checkbox list, the hours grid);
 * pointing `label[for]` at a container would be invalid, so groups stay unassociated.
 */
export function Field({
  label,
  description,
  children,
  className = "",
}: FieldProps) {
  const generatedId = useId();
  const descriptionId = `${generatedId}-description`;
  const onlyChild =
    Children.count(children) === 1 ? Children.toArray(children)[0] : null;
  const isGroup =
    isValidElement(onlyChild) &&
    (onlyChild.type === "div" || onlyChild.type === "span");
  const canAssociate = onlyChild !== null && !isGroup;

  const control =
    canAssociate && isValidElement<AssociableProps>(onlyChild)
      ? cloneElement(onlyChild, {
          id: onlyChild.props.id ?? generatedId,
          ...(description ? { "aria-describedby": descriptionId } : {}),
        })
      : children;

  return (
    <div className={`grid gap-1.5 ${className}`}>
      <Label htmlFor={canAssociate ? generatedId : undefined}>{label}</Label>
      {control}
      {description ? (
        <p
          id={descriptionId}
          className="text-xs leading-relaxed text-muted-foreground"
        >
          {description}
        </p>
      ) : null}
    </div>
  );
}

export function SectionHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <CardHeader>
      <CardTitle>{title}</CardTitle>
      <CardDescription>{description}</CardDescription>
    </CardHeader>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-dashed p-5 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}
