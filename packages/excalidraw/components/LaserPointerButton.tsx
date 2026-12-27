import clsx from "clsx";

import { IconButton } from "./IconButton";
import { drawShapeToolIcon } from "./icons";

type DrawToShapeButtonProps = {
  title?: string;
  checked: boolean;
  onChange?(): void;
  isMobile?: boolean;
};

export const DrawToShapeButton = (props: DrawToShapeButtonProps) => {
  return (
    <IconButton
      className={clsx("ToolIcon__DrawToShape", {
        "is-mobile": props.isMobile,
      })}
      type="toggle"
      size="small"
      icon={drawShapeToolIcon}
      checked={props.checked}
      title={`${props.title}`}
      aria-label={`${props.title}`}
      data-testid="toolbar-LaserPointer"
      onSelect={() => props.onChange?.()}
    />
  );
};
