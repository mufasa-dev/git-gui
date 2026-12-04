import { JSX } from "solid-js";

type Props = {
    children: JSX.Element;
    class: string;
    disabled?: boolean;
    onClick: () => void;
    title?: string;
};

export default function Button(props: Props) {
    return <button class={props.class} disabled={props.disabled} onClick={props.onClick} title={props.title}>
        {props.children}
    </button>
}