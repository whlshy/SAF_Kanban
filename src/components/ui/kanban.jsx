'use client';
import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  defaultDropAnimation,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Slot } from '@radix-ui/react-slot';

// While a card is dragged, auto-scroll only the column (up and down) and the
// board (sideways), never the page: the page only scrolls down to the footer,
// and dragging a card to the bottom of a column kept pulling the footer in.
const autoScroll = { canScroll: (element) => element !== document.scrollingElement };

const KanbanContext = React.createContext({
  columns: {},
  setColumns: () => { },
  getItemId: () => '',
  columnIds: [],
  activeId: null,
  setActiveId: () => { },
  findContainer: () => undefined,
  isColumn: () => false,
});

const ColumnContext = React.createContext({
  attributes: {},
  listeners: undefined,
  isDragging: false,
  disabled: false,
});

const ItemContext = React.createContext({
  listeners: undefined,
  isDragging: false,
  disabled: false,
});

const dropAnimationConfig = {
  ...defaultDropAnimation,
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: '0.4',
      },
    },
  }),
};

// When hovering an item in another column, insert after it if the dragged
// item sits below the item's midpoint (otherwise dropping at the bottom
// lands one slot too early).
const getInsertOffset = (active, over) => {
  const translated = active.rect.current.translated;
  if (!translated || !over.rect) return 0;
  return translated.top > over.rect.top + over.rect.height / 2 ? 1 : 0;
};

function Kanban(
  {
    value,
    onValueChange,
    getItemValue,
    children,
    className,
    onMove,
    allowReorder = true,
  }
) {
  const columns = value;
  const setColumns = onValueChange;
  const [activeId, setActiveId] = React.useState(null);
  const dragStartColumnsRef = React.useRef(null);

  // Mouse drags start after moving 10px. Touch drags need a short long-press,
  // so a quick swipe over a card scrolls the board instead of grabbing it.
  const sensors = useSensors(useSensor(MouseSensor, {
    activationConstraint: {
      distance: 10,
    },
  }), useSensor(TouchSensor, {
    activationConstraint: {
      delay: 250,
      tolerance: 8,
    },
  }), useSensor(KeyboardSensor, {
    coordinateGetter: sortableKeyboardCoordinates,
  }));

  const columnIds = React.useMemo(() => Object.keys(columns), [columns]);

  const isColumn = React.useCallback((id) => columnIds.includes(id), [columnIds]);

  const findContainer = React.useCallback((id) => {
    if (isColumn(id)) return id;
    return columnIds.find((key) => columns[key].some((item) => getItemValue(item) === id));
  }, [columns, columnIds, getItemValue, isColumn]);

  const findContainerIn = React.useCallback((id, sourceColumns) => {
    if (!sourceColumns) return undefined;
    if (Object.prototype.hasOwnProperty.call(sourceColumns, id)) return id;
    return Object.keys(sourceColumns).find((key) =>
      sourceColumns[key].some((item) => getItemValue(item) === id)
    );
  }, [getItemValue]);

  const handleDragStart = React.useCallback((event) => {
    dragStartColumnsRef.current = columns;
    setActiveId(event.active.id);
  }, [columns]);

  const handleDragOver = React.useCallback((event) => {
    const { active, over } = event;
    if (!over) return;

    if (isColumn(active.id)) return;

    const activeContainer = findContainer(active.id);
    const overContainer = findContainer(over.id);

    // Only handle moving items between different columns
    if (!activeContainer || !overContainer || activeContainer === overContainer) {
      return;
    }

    const activeItems = [...columns[activeContainer]];
    const overItems = [...columns[overContainer]];

    const activeIndex = activeItems.findIndex((item) => getItemValue(item) === active.id);
    if (activeIndex < 0) return;

    let overIndex = overItems.findIndex((item) => getItemValue(item) === over.id);

    // If dropping on the column itself, not an item
    if (isColumn(over.id) || overIndex < 0) {
      overIndex = overItems.length;
    } else {
      overIndex += getInsertOffset(active, over);
    }

    const [movedItem] = activeItems.splice(activeIndex, 1);
    overItems.splice(overIndex, 0, movedItem);

    setColumns({
      ...columns,
      [activeContainer]: activeItems,
      [overContainer]: overItems,
    });
  }, [findContainer, getItemValue, isColumn, setColumns, columns]);

  const handleDragCancel = React.useCallback(() => {
    if (dragStartColumnsRef.current) {
      setColumns(dragStartColumnsRef.current);
    }
    dragStartColumnsRef.current = null;
    setActiveId(null);
  }, [setColumns]);

  const handleDragEnd = React.useCallback((event) => {
    const { active, over } = event;
    const previousColumns = dragStartColumnsRef.current || columns;
    dragStartColumnsRef.current = null;
    setActiveId(null);

    if (!over) {
      setColumns(previousColumns);
      return;
    }

    // Handle column reordering
    if (isColumn(active.id) && isColumn(over.id)) {
      const activeIndex = columnIds.indexOf(active.id);
      const overIndex = columnIds.indexOf(over.id);
      if (activeIndex !== overIndex) {
        const newOrder = arrayMove(Object.keys(columns), activeIndex, overIndex);
        const newColumns = {};
        newOrder.forEach((key) => {
          newColumns[key] = columns[key];
        });
        setColumns(newColumns);
      }
      return;
    }

    const activeContainer = findContainerIn(active.id, previousColumns);
    const overContainer = findContainer(over.id);

    if (!activeContainer || !overContainer) {
      setColumns(previousColumns);
      return;
    }

    const sourceItems = [...previousColumns[activeContainer]];
    const activeIndex = sourceItems.findIndex((item) => getItemValue(item) === active.id);
    if (activeIndex < 0) {
      setColumns(previousColumns);
      return;
    }

    let nextColumns = previousColumns;
    let overIndex;

    if (activeContainer === overContainer) {
      if (!allowReorder) {
        setColumns(previousColumns);
        return;
      }
      overIndex = isColumn(over.id)
        ? sourceItems.length - 1
        : sourceItems.findIndex((item) => getItemValue(item) === over.id);

      if (overIndex < 0) overIndex = activeIndex;

      if (activeIndex !== overIndex) {
        nextColumns = {
          ...previousColumns,
          [activeContainer]: arrayMove(sourceItems, activeIndex, overIndex),
        };
      }
    } else {
      // handleDragOver already moved the item into the target column in the
      // live state; if so, keep that arrangement and only reorder within it.
      const liveTarget = columns[overContainer];
      const liveIndex = liveTarget.findIndex((item) => getItemValue(item) === active.id);

      if (liveIndex >= 0) {
        const liveOverIndex = !allowReorder
          ? liveIndex
          : isColumn(over.id)
            ? liveTarget.length - 1
            : liveTarget.findIndex((item) => getItemValue(item) === over.id);
        overIndex = liveOverIndex < 0 ? liveIndex : liveOverIndex;

        nextColumns = {
          ...columns,
          [overContainer]: liveIndex === overIndex
            ? liveTarget
            : arrayMove(liveTarget, liveIndex, overIndex),
        };
      } else {
        const targetItems = [...previousColumns[overContainer]];
        const [movedItem] = sourceItems.splice(activeIndex, 1);

        overIndex = !allowReorder || isColumn(over.id)
          ? targetItems.length
          : targetItems.findIndex((item) => getItemValue(item) === over.id);

        if (overIndex < 0) overIndex = targetItems.length;
        else if (allowReorder) overIndex += getInsertOffset(active, over);
        targetItems.splice(overIndex, 0, movedItem);

        nextColumns = {
          ...previousColumns,
          [activeContainer]: sourceItems,
          [overContainer]: targetItems,
        };
      }
    }

    setColumns(nextColumns);

    if (onMove) {
      onMove({
        event,
        activeContainer,
        activeIndex,
        overContainer,
        overIndex,
        previousColumns,
        columns: nextColumns,
      });
    }
  }, [allowReorder, columnIds, columns, findContainer, findContainerIn, getItemValue, isColumn, setColumns, onMove]);

  const contextValue = React.useMemo(() => ({
    columns,
    setColumns,
    getItemId: getItemValue,
    columnIds,
    activeId,
    setActiveId,
    findContainer,
    isColumn,
    allowReorder,
  }), [columns, setColumns, getItemValue, columnIds, activeId, findContainer, isColumn, allowReorder]);

  return (
    <KanbanContext.Provider value={contextValue}>
      <DndContext
        sensors={sensors}
        autoScroll={autoScroll}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragCancel={handleDragCancel}
        onDragEnd={handleDragEnd}>
        <div
          data-slot="kanban"
          data-dragging={activeId !== null}
          className={cn(className)}>
          {children}
        </div>
      </DndContext>
    </KanbanContext.Provider>
  );
}

function KanbanBoard({
  children,
  className,
  style
}) {
  const { columnIds } = React.useContext(KanbanContext);

  return (
    <SortableContext items={columnIds} strategy={rectSortingStrategy}>
      <div
        data-slot="kanban-board"
        style={style}
        className={cn('grid auto-rows-fr sm:grid-cols-4 gap-4', className)}>
        {children}
      </div>
    </SortableContext>
  );
}

function KanbanColumn({
  value,
  className,
  children,
  disabled
}) {
  const {
    setNodeRef,
    transform,
    transition,
    attributes,
    listeners,
    isDragging: isSortableDragging,
  } = useSortable({
    id: value,
    disabled,
  });

  const { activeId, isColumn } = React.useContext(KanbanContext);
  const isColumnDragging = activeId ? isColumn(activeId) : false;

  const style = {
    transition,
    transform: CSS.Translate.toString(transform)
  };

  return (
    <ColumnContext.Provider value={{ attributes, listeners, isDragging: isColumnDragging, disabled }}>
      <div
        data-slot="kanban-column"
        data-value={value}
        data-dragging={isSortableDragging}
        data-disabled={disabled}
        ref={setNodeRef}
        style={style}
        className={cn(
          'group/kanban-column flex flex-col',
          isSortableDragging && 'opacity-50',
          disabled && 'opacity-50',
          className
        )}>
        {children}
      </div>
    </ColumnContext.Provider>
  );
}

function KanbanColumnHandle({
  asChild,
  className,
  children,
  cursor = true
}) {
  const { attributes, listeners, isDragging, disabled } = React.useContext(ColumnContext);

  const Comp = asChild ? Slot : 'div';

  return (
    <Comp
      data-slot="kanban-column-handle"
      data-dragging={isDragging}
      data-disabled={disabled}
      {...attributes}
      {...listeners}
      className={cn(
        'opacity-0 transition-opacity group-hover/kanban-column:opacity-100',
        cursor && (isDragging ? '!cursor-grabbing' : '!cursor-grab'),
        className
      )}>
      {children}
    </Comp>
  );
}

function KanbanItem({
  value,
  asChild = false,
  className,
  children,
  disabled
}) {
  const {
    setNodeRef,
    transform,
    transition,
    attributes,
    listeners,
    isDragging: isSortableDragging,
  } = useSortable({
    id: value,
    disabled,
  });

  const { activeId, isColumn } = React.useContext(KanbanContext);
  const isItemDragging = activeId ? !isColumn(activeId) : false;

  const style = {
    transition,
    transform: CSS.Translate.toString(transform)
  };

  const Comp = asChild ? Slot : 'div';

  return (
    <ItemContext.Provider value={{ listeners, isDragging: isItemDragging, disabled }}>
      <Comp
        data-slot="kanban-item"
        data-value={value}
        data-dragging={isSortableDragging}
        data-disabled={disabled}
        ref={setNodeRef}
        style={style}
        {...attributes}
        className={cn(isSortableDragging && 'opacity-50', disabled && 'opacity-50', className)}>
        {children}
      </Comp>
    </ItemContext.Provider>
  );
}

function KanbanItemHandle({
  asChild,
  className,
  children,
  cursor = true
}) {
  const { listeners, isDragging, disabled } = React.useContext(ItemContext);

  const Comp = asChild ? Slot : 'div';

  return (
    <Comp
      data-slot="kanban-item-handle"
      data-dragging={isDragging}
      data-disabled={disabled}
      {...listeners}
      className={cn(cursor && (isDragging ? '!cursor-grabbing' : '!cursor-grab'), className)}>
      {children}
    </Comp>
  );
}

const noReorderStrategy = () => null;

function KanbanColumnContent({
  value,
  className,
  children
}) {
  const { columns, getItemId, allowReorder = true } = React.useContext(KanbanContext);

  const itemIds = React.useMemo(() => columns[value].map(getItemId), [columns, getItemId, value]);

  return (
    <SortableContext items={itemIds} strategy={allowReorder ? verticalListSortingStrategy : noReorderStrategy}>
      <div
        data-slot="kanban-column-content"
        className={cn('flex flex-col gap-2', className)}>
        {children}
      </div>
    </SortableContext>
  );
}

function KanbanOverlay({
  children,
  className
}) {
  const { activeId, isColumn } = React.useContext(KanbanContext);
  const [dimensions, setDimensions] = React.useState(null);

  React.useEffect(() => {
    if (activeId) {
      const element = document.querySelector(
        `[data-slot="kanban-${isColumn(activeId) ? 'column' : 'item'}"][data-value="${activeId}"]`
      );
      if (element) {
        const rect = element.getBoundingClientRect();
        setDimensions({ width: rect.width, height: rect.height });
      }
    } else {
      setDimensions(null);
    }
  }, [activeId]);

  const style = {
    width: dimensions?.width,
    height: dimensions?.height
  };

  const content = React.useMemo(() => {
    if (!activeId) return null;
    if (typeof children === 'function') {
      return children({
        value: activeId,
        variant: isColumn(activeId) ? 'column' : 'item',
      });
    }
    return children;
  }, [activeId, children, isColumn]);

  return (
    <DragOverlay dropAnimation={dropAnimationConfig}>
      <div
        data-slot="kanban-overlay"
        data-dragging={true}
        style={style}
        className={cn('pointer-events-none', className, activeId ? '!cursor-grabbing' : '')}>
        {content}
      </div>
    </DragOverlay>
  );
}

export {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnHandle,
  KanbanItem,
  KanbanItemHandle,
  KanbanColumnContent,
  KanbanOverlay,
};
